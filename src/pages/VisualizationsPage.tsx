import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, BarChart3, Download, FileCode, Image as ImageIcon, Maximize2, X } from 'lucide-react';
import { DynamicChart } from '../components/DynamicChart';
import { Badge, Button, EmptyState, Select } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  buildHistogramData,
  buildScatterData,
  computeDatasetAnalytics,
  downloadTextFile,
  exportChartPng,
  exportChartSvg,
  exportDatasetChartCsv,
  formatCurrencyCompact,
} from '../lib/dataEngine';
import type { ChartKind, ChartSpec } from '../types';

type ChartFilter = 'all' | 'bar' | 'line' | 'donut' | 'scatter' | 'histogram';
type DateRangeFilter = 'Last 12 Months' | 'Q4 2026' | 'Q3 2026';

interface VizCardSpec extends ChartSpec {
  id: string;
  filterGroup: ChartFilter;
  centerLabel?: string;
  centerValue?: string;
  lineColor?: string;
}

export function VisualizationsPage() {
  const { datasets, activeDataset, setActiveDatasetId, setRoute, showToast } = useWorkspace();

  const [chartTypeFilter, setChartTypeFilter] = useState<ChartFilter>('all');
  const [dateFilter, setDateFilter] = useState<DateRangeFilter>('Last 12 Months');
  const [selectedMetric, setSelectedMetric] = useState<string>('');
  const [expandedChart, setExpandedChart] = useState<VizCardSpec | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);

  const chartRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const expandedChartRef = useRef<HTMLDivElement | null>(null);

  const numericCols = useMemo(
    () => activeDataset.columns.filter((c) => c.kind === 'NUM').map((c) => c.name),
    [activeDataset],
  );
  const labelCol = useMemo(
    () => activeDataset.columns.find((c) => c.kind === 'CAT' || c.kind === 'TEXT')?.name,
    [activeDataset],
  );

  const [scatterX, setScatterX] = useState<string>('');
  const [scatterY, setScatterY] = useState<string>('');
  const [histCol, setHistCol] = useState<string>('');

  useEffect(() => {
    const preferredMetric =
      numericCols.find((c) => /sales|revenue|amount|total/i.test(c)) ?? numericCols[0] ?? '';
    setSelectedMetric(preferredMetric);
    setScatterX(numericCols[0] ?? '');
    setScatterY(numericCols[1] ?? numericCols[0] ?? '');
    setHistCol(preferredMetric);
  }, [activeDataset.id, numericCols]);

  useEffect(() => {
    if (!expandedChart && !exportMenuOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExpandedChart(null);
        setExportMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [expandedChart, exportMenuOpen]);

  const analytics = useMemo(
    () => computeDatasetAnalytics(activeDataset, dateFilter, selectedMetric || undefined),
    [activeDataset, dateFilter, selectedMetric],
  );

  const scatterData = useMemo(() => {
    if (!scatterX || !scatterY) return [];
    return buildScatterData(activeDataset.rows, scatterX, scatterY, labelCol, 150);
  }, [activeDataset.rows, scatterX, scatterY, labelCol]);

  const histogramData = useMemo(() => {
    if (!histCol) return [];
    return buildHistogramData(activeDataset.rows, histCol, 6);
  }, [activeDataset.rows, histCol]);

  const salesPrefix = analytics.isSalesCurrency ? '$' : '';
  const metricLabel = analytics.salesCol ?? 'Value';
  const groupLabel = analytics.categoryCol ?? 'Group';
  const itemLabel = analytics.productCol ?? 'Item';
  const secondaryLabel = analytics.profitCol ?? metricLabel;
  const secondaryIsCurrency = analytics.profitCol ? analytics.isProfitCurrency : analytics.isSalesCurrency;
  const secondaryTotal = analytics.profitCol ? analytics.totalProfit : analytics.totalSales;

  const cards = useMemo<VizCardSpec[]>(() => {
    const rowScope = `${analytics.filteredRowCount.toLocaleString()} rows`;
    const list: VizCardSpec[] = [
      {
        id: 'sales-by-category',
        title: `${metricLabel} by ${groupLabel}`,
        subtitle: `Grouped total across ${rowScope}`,
        type: 'bar',
        filterGroup: 'bar',
        valuePrefix: salesPrefix,
        data: analytics.salesByCategory,
      },
      {
        id: 'profit-by-category',
        title: `${secondaryLabel} Share by ${groupLabel}`,
        subtitle: `Contribution share across ${rowScope}`,
        type: 'donut',
        filterGroup: 'donut',
        valuePrefix: secondaryIsCurrency ? '$' : '',
        centerLabel: `Total ${secondaryLabel}`,
        centerValue: secondaryIsCurrency
          ? formatCurrencyCompact(secondaryTotal)
          : Math.round(secondaryTotal).toLocaleString(),
        data: analytics.profitByCategory,
      },
      {
        id: 'monthly-revenue-trend',
        title: `${metricLabel} Trend`,
        subtitle: analytics.monthCol
          ? `By ${analytics.monthCol} across ${rowScope}`
          : `Bucketed sequence across ${rowScope}`,
        type: 'line',
        filterGroup: 'line',
        valuePrefix: salesPrefix,
        lineColor: '#06B6D4',
        data: analytics.monthlyTrend,
      },
      {
        id: 'product-performance',
        title: `Top ${itemLabel} by ${metricLabel}`,
        subtitle: `Ranked top ${analytics.productPerformance.length} entries across ${rowScope}`,
        type: 'horizontal-bar',
        filterGroup: 'bar',
        valuePrefix: salesPrefix,
        data: analytics.productPerformance,
      },
    ];

    if (numericCols.length >= 2) {
      list.push({
        id: 'metric-correlation',
        title: scatterX && scatterY ? `${scatterX} vs ${scatterY}` : 'Metric Correlation',
        subtitle: `Scatter plot of ${scatterData.length} paired numeric rows`,
        type: 'scatter',
        filterGroup: 'scatter',
        xLabel: scatterX || 'X',
        yLabel: scatterY || 'Y',
        data: scatterData,
      });
    }

    if (numericCols.length >= 1) {
      list.push({
        id: 'value-distribution',
        title: histCol ? `${histCol} Distribution` : 'Value Distribution',
        subtitle: 'Histogram across 6 contiguous numeric intervals',
        type: 'histogram',
        filterGroup: 'histogram',
        xLabel: histCol || 'Value',
        data: histogramData,
      });
    }

    return list;
  }, [
    analytics,
    groupLabel,
    histCol,
    histogramData,
    itemLabel,
    metricLabel,
    numericCols.length,
    salesPrefix,
    scatterData,
    scatterX,
    scatterY,
    secondaryIsCurrency,
    secondaryLabel,
    secondaryTotal,
  ]);

  const visibleCards = useMemo(
    () => (chartTypeFilter === 'all' ? cards : cards.filter((c) => c.filterGroup === chartTypeFilter)),
    [cards, chartTypeFilter],
  );

  const handleExportSvg = (container: HTMLDivElement | null, title: string) => {
    const ok = exportChartSvg(container, title);
    showToast(ok ? `Downloaded ${title} SVG` : 'Could not export chart SVG');
  };

  const handleExportPng = async (container: HTMLDivElement | null, title: string) => {
    const ok = await exportChartPng(container, title);
    showToast(ok ? `Downloaded ${title} PNG` : 'Could not export chart PNG');
  };

  const handleExportStudioJson = () => {
    const bundle = {
      dataset: activeDataset.name,
      rowsEvaluated: analytics.filteredRowCount,
      metric: metricLabel,
      dateRange: analytics.dateFilterMatched ? dateFilter : 'All available rows',
      exportedAt: new Date().toISOString(),
      charts: visibleCards.map((c) => ({
        id: c.id,
        title: c.title,
        type: c.type,
        valuePrefix: c.valuePrefix ?? '',
        data: c.data,
      })),
    };
    downloadTextFile(
      `${activeDataset.id}-visualizations.json`,
      JSON.stringify(bundle, null, 2),
      'application/json',
    );
    setExportMenuOpen(false);
    showToast('Exported visualization studio JSON bundle');
  };

  const handleExportStudioCsv = () => {
    const lines = ['Chart,Label,Value,Secondary'];
    for (const chart of visibleCards) {
      for (const d of chart.data) {
        const cTitle = `"${chart.title.replace(/"/g, '""')}"`;
        const label = `"${String(d.name).replace(/"/g, '""')}"`;
        lines.push(`${cTitle},${label},${d.value},${d.secondary ?? ''}`);
      }
    }
    downloadTextFile(
      `${activeDataset.id}-visualizations.csv`,
      lines.join('\n'),
      'text/csv;charset=utf-8;',
    );
    setExportMenuOpen(false);
    showToast('Exported combined charts CSV');
  };

  const hasChartableData = activeDataset.rows.length > 0 && visibleCards.length > 0;

  return (
    <div className="flex flex-col gap-6">
      {/* A. Page Header & Studio Controls */}
      <section className="flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-headline-lg text-on-surface tracking-tight">Visualizations</h1>
            <Badge tone="neutral" className="tabular-nums">
              {analytics.filteredRowCount.toLocaleString()} rows
            </Badge>
            {activeDataset.isSample && <Badge tone="warning">Sample Dataset</Badge>}
          </div>
          <p className="text-body-md text-on-surface-muted mt-1">
            Explore interactive charts, correlations, and distributions computed directly from{' '}
            <span className="font-mono text-on-surface">{activeDataset.name}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            aria-label="Select Chart Type"
            value={chartTypeFilter}
            onChange={(e) => setChartTypeFilter(e.target.value as ChartFilter)}
          >
            <option value="all">All Chart Types</option>
            <option value="bar">Bar Charts</option>
            <option value="line">Line Charts</option>
            <option value="donut">Donut Charts</option>
            <option value="scatter">Scatter Plots</option>
            <option value="histogram">Histograms</option>
          </Select>

          <Select
            aria-label="Dataset selector"
            value={activeDataset.id}
            onChange={(e) => setActiveDatasetId(e.target.value)}
            className="max-w-[220px]"
          >
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name}
              </option>
            ))}
          </Select>

          {numericCols.length > 0 && (
            <Select
              aria-label="Primary metric"
              value={selectedMetric}
              onChange={(e) => setSelectedMetric(e.target.value)}
            >
              {numericCols.map((col) => (
                <option key={col} value={col}>
                  Metric: {col}
                </option>
              ))}
            </Select>
          )}

          <Select
            aria-label="Date filter"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as DateRangeFilter)}
          >
            <option value="Last 12 Months">Last 12 Months</option>
            <option value="Q4 2026">Q4 2026</option>
            <option value="Q3 2026">Q3 2026</option>
          </Select>

          <div className="relative">
            <Button
              variant="primary"
              onClick={() => setExportMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
            >
              <Download className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Export Studio</span>
            </Button>
            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-2 w-48 bg-surface border border-border rounded-lg shadow-xl py-1 z-30"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportStudioJson}
                  className="w-full text-left px-3.5 py-2 text-body-md text-on-surface hover:bg-surface-secondary cursor-pointer"
                >
                  Export JSON Bundle
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={handleExportStudioCsv}
                  className="w-full text-left px-3.5 py-2 text-body-md text-on-surface hover:bg-surface-secondary cursor-pointer"
                >
                  Export Combined CSV
                </button>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Honest Date Filter Notice */}
      {!analytics.dateFilterMatched && dateFilter !== 'Last 12 Months' && (
        <section
          role="status"
          className="rounded-lg border border-warning/40 bg-warning-container px-4 py-3 flex items-start gap-2.5 text-on-warning-container"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-body-md leading-snug">
            No rows in <span className="font-mono">{activeDataset.name}</span> matched{' '}
            <span className="font-semibold">{dateFilter}</span>. Charts currently show all{' '}
            {analytics.filteredRowCount.toLocaleString()} indexed rows instead.
          </p>
        </section>
      )}

      {/* B. Main Chart Grid or Empty State */}
      {!hasChartableData ? (
        <EmptyState
          icon={<BarChart3 className="w-6 h-6" aria-hidden="true" />}
          title="No charts available for this selection"
          description="Try switching chart type filter or upload a dataset with numeric columns in Data Workspace."
          action={
            <Button variant="primary" onClick={() => setRoute('data-workspace')}>
              Open Data Workspace
            </Button>
          }
        />
      ) : (
        <section
          className={`grid grid-cols-1 ${visibleCards.length > 1 ? 'lg:grid-cols-2' : ''} gap-5 items-stretch`}
        >
          {visibleCards.map((card) => (
            <article
              key={card.id}
              className="bg-surface border border-border rounded-lg p-5 flex flex-col gap-4 h-full"
            >
              <header className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-headline-md text-on-surface truncate">{card.title}</h2>
                  <p className="text-body-md text-on-surface-muted truncate">{card.subtitle}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={() => {
                      exportDatasetChartCsv(card.title, card.data);
                      showToast(`Downloaded ${card.title} CSV`);
                    }}
                    aria-label={`Export ${card.title} as CSV`}
                    title="Download CSV"
                  >
                    <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={() => handleExportSvg(chartRefs.current[card.id] ?? null, card.title)}
                    aria-label={`Export ${card.title} as SVG`}
                    title="Download SVG"
                  >
                    <FileCode className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={() => void handleExportPng(chartRefs.current[card.id] ?? null, card.title)}
                    aria-label={`Export ${card.title} as PNG`}
                    title="Download PNG"
                  >
                    <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                  <Button
                    variant="icon"
                    size="sm"
                    onClick={() => setExpandedChart(card)}
                    aria-label={`Expand ${card.title}`}
                    title="Expand chart"
                  >
                    <Maximize2 className="w-3.5 h-3.5" aria-hidden="true" />
                  </Button>
                </div>
              </header>

              {card.id === 'metric-correlation' && numericCols.length >= 2 && (
                <div className="flex flex-wrap items-center gap-3 text-label-sm">
                  <label className="text-on-surface-muted flex items-center gap-1.5">
                    X Axis:
                    <select
                      value={scatterX}
                      onChange={(e) => setScatterX(e.target.value)}
                      className="px-2 py-1 rounded bg-surface-secondary border border-border text-on-surface text-label-sm cursor-pointer focus:border-indigo focus:outline-none"
                    >
                      {numericCols.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="text-on-surface-muted flex items-center gap-1.5">
                    Y Axis:
                    <select
                      value={scatterY}
                      onChange={(e) => setScatterY(e.target.value)}
                      className="px-2 py-1 rounded bg-surface-secondary border border-border text-on-surface text-label-sm cursor-pointer focus:border-indigo focus:outline-none"
                    >
                      {numericCols.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              {card.id === 'value-distribution' && numericCols.length >= 1 && (
                <div className="flex items-center gap-2 text-label-sm">
                  <label className="text-on-surface-muted flex items-center gap-1.5">
                    Column:
                    <select
                      value={histCol}
                      onChange={(e) => setHistCol(e.target.value)}
                      className="px-2 py-1 rounded bg-surface-secondary border border-border text-on-surface text-label-sm cursor-pointer focus:border-indigo focus:outline-none"
                    >
                      {numericCols.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              )}

              <div
                ref={(el) => {
                  chartRefs.current[card.id] = el;
                }}
                className="my-auto w-full"
              >
                <DynamicChart
                  type={card.type as ChartKind}
                  data={card.data}
                  valuePrefix={card.valuePrefix}
                  donutCenterLabel={card.centerLabel}
                  donutCenterValue={card.centerValue}
                  lineColor={card.lineColor}
                  xLabel={card.xLabel}
                  yLabel={card.yLabel}
                  height={240}
                />
              </div>
            </article>
          ))}
        </section>
      )}

      {/* Expand Chart Modal */}
      {expandedChart && (
        <div
          className="fixed inset-0 z-50 bg-background/80 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label={expandedChart.title}
          onClick={() => setExpandedChart(null)}
        >
          <div
            className="bg-surface border border-border rounded-lg p-6 max-w-4xl w-full flex flex-col gap-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
              <div className="min-w-0">
                <h2 className="text-headline-md text-on-surface">{expandedChart.title}</h2>
                <p className="text-label-md text-on-surface-muted mt-0.5">
                  {expandedChart.subtitle} · <span className="font-mono">{activeDataset.name}</span> ·{' '}
                  {analytics.dateFilterMatched ? dateFilter : 'All available rows'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    exportDatasetChartCsv(expandedChart.title, expandedChart.data);
                    showToast(`Downloaded ${expandedChart.title} CSV`);
                  }}
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  CSV
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleExportSvg(expandedChartRef.current, expandedChart.title)}
                >
                  <FileCode className="w-3.5 h-3.5" aria-hidden="true" />
                  SVG
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => void handleExportPng(expandedChartRef.current, expandedChart.title)}
                >
                  <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
                  PNG
                </Button>
                <Button
                  variant="icon"
                  size="sm"
                  onClick={() => setExpandedChart(null)}
                  aria-label="Close expanded chart"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </Button>
              </div>
            </div>
            <div ref={expandedChartRef} className="w-full">
              <DynamicChart
                type={expandedChart.type}
                data={expandedChart.data}
                valuePrefix={expandedChart.valuePrefix}
                donutCenterLabel={expandedChart.centerLabel}
                donutCenterValue={expandedChart.centerValue}
                xLabel={expandedChart.xLabel}
                yLabel={expandedChart.yLabel}
                height={360}
                lineColor={expandedChart.type === 'line' ? '#06B6D4' : '#6366F1'}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
