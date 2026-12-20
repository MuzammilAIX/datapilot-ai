import { useMemo, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  BarChart2,
  CheckCircle2,
  Clock,
  Columns3,
  Database,
  FileDown,
  FileSpreadsheet,
  MessageSquareCode,
  Percent,
  RefreshCw,
  Rows3,
  Sparkles,
  TrendingUp,
  UploadCloud,
  XCircle,
} from 'lucide-react';
import { DynamicChart } from '../components/DynamicChart';
import { Badge, Button, Card } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { computeDatasetAnalytics, isCurrencyLikeColumn } from '../lib/dataEngine';
import { getGeminiModelOption } from '../lib/geminiModels';

interface OverviewKpiItem {
  label: string;
  value: string | number;
  description: string;
  icon: ReactNode;
  tone: 'primary' | 'secondary';
}

export function OverviewPage() {
  const {
    activeDataset,
    history,
    reports,
    health,
    settings,
    workspaceLoading,
    refreshWorkspace,
    setRoute,
    openHistoryInAnalyst,
  } = useWorkspace();

  const analytics = useMemo(() => computeDatasetAnalytics(activeDataset), [activeDataset]);

  const recentActivity = history.slice(0, 3);
  const analysesCount = history.length;

  const historyChartCount = useMemo(
    () =>
      history.reduce(
        (sum, item) =>
          sum +
          item.messages.filter(
            (m) => m.structured?.primaryChart && m.structured.primaryChart.data.length > 0,
          ).length,
        0,
      ),
    [history],
  );
  const activeDatasetCharts =
    (analytics.monthlyTrend.length > 0 ? 1 : 0) +
    (analytics.salesByCategory.length > 0 ? 1 : 0) +
    (analytics.profitByCategory.length > 0 ? 1 : 0) +
    (analytics.productPerformance.length > 0 ? 1 : 0);
  const chartsCount = activeDatasetCharts + historyChartCount;

  const numericColumnCount = useMemo(
    () => activeDataset.columns.filter((c) => c.kind === 'NUM').length,
    [activeDataset.columns],
  );
  const categoricalColumnCount = activeDataset.columns.length - numericColumnCount;

  const isHealthy = activeDataset.missingCells === 0 && activeDataset.duplicateRows === 0;
  const primaryMetricName = analytics.salesCol ?? 'Metric';
  const isCurrencyMetric = isCurrencyLikeColumn(analytics.salesCol ?? '');

  const trendTitle = analytics.monthCol
    ? `${primaryMetricName} by ${analytics.monthCol}`
    : `${primaryMetricName} Trend`;
  const trendSubtitle = analytics.monthCol
    ? `Progression across ${analytics.monthlyTrend.length} ${analytics.monthCol.toLowerCase()} periods · ${activeDataset.name}`
    : `Bucketed across ${activeDataset.rows.length.toLocaleString()} indexed rows · ${activeDataset.name}`;
  const categoryTitle = analytics.categoryCol
    ? `${primaryMetricName} by ${analytics.categoryCol}`
    : `${primaryMetricName} Breakdown`;

  const latestPeriodDelta = useMemo(() => {
    const points = analytics.monthlyTrend;
    if (points.length < 2) return null;
    const prev = points[points.length - 2];
    const curr = points[points.length - 1];
    if (!Number.isFinite(prev.value) || !Number.isFinite(curr.value) || prev.value === 0) {
      return null;
    }
    const pct = ((curr.value - prev.value) / Math.abs(prev.value)) * 100;
    return {
      periodLabel: `${curr.name} vs ${prev.name}`,
      pct,
      formatted: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`,
    };
  }, [analytics.monthlyTrend]);

  const selectedModelMeta = useMemo(
    () => getGeminiModelOption(settings.selectedModel || health.model),
    [settings.selectedModel, health.model],
  );

  const aiConnection = useMemo(() => {
    const providerName = selectedModelMeta.provider === 'openai' ? 'OpenAI' : 'Gemini';
    const providerConfigured =
      selectedModelMeta.provider === 'openai'
        ? Boolean(health.openaiConfigured)
        : Boolean(health.geminiConfigured);

    if (health.status === 'offline' || health.httpStatus === 0) {
      return {
        label: `${providerName} · Unavailable`,
        detail: `Backend unreachable for ${selectedModelMeta.shortLabel}`,
        tone: 'text-on-error-container font-medium',
        dotClass: 'bg-error',
      };
    }

    if (providerConfigured) {
      return {
        label: `${providerName} · ${selectedModelMeta.shortLabel}`,
        detail: `Connected (${selectedModelMeta.label})`,
        tone: 'text-on-success-container font-medium',
        dotClass: 'bg-success',
      };
    }

    if (health.status === 'degraded' || (!health.geminiConfigured && !health.openaiConfigured)) {
      return {
        label: `${providerName} · Unavailable`,
        detail: `API key not configured for ${selectedModelMeta.shortLabel}`,
        tone: 'text-on-warning-container font-medium',
        dotClass: 'bg-warning',
      };
    }

    return {
      label: `${providerName} · Key Required`,
      detail: `${providerName} API key missing for ${selectedModelMeta.shortLabel}`,
      tone: 'text-on-warning-container font-medium',
      dotClass: 'bg-warning',
    };
  }, [
    health.geminiConfigured,
    health.httpStatus,
    health.openaiConfigured,
    health.status,
    selectedModelMeta,
  ]);

  const kpiCards: OverviewKpiItem[] = [
    {
      label: 'Dataset Rows',
      value: activeDataset.displayRowCount.toLocaleString(),
      description:
        activeDataset.rows.length < activeDataset.displayRowCount
          ? `${activeDataset.rows.length.toLocaleString()} rows indexed for live preview`
          : `Records in ${activeDataset.format}`,
      icon: <Rows3 className="w-[18px] h-[18px]" aria-hidden="true" />,
      tone: 'primary',
    },
    {
      label: 'Schema Columns',
      value: activeDataset.columns.length,
      description: `${numericColumnCount} numeric · ${categoricalColumnCount} categorical/text`,
      icon: <Columns3 className="w-[18px] h-[18px]" aria-hidden="true" />,
      tone: 'secondary',
    },
    {
      label: 'Analyses Run',
      value: analysesCount,
      description:
        reports.length > 0
          ? `${reports.length} executive ${reports.length === 1 ? 'report' : 'reports'} saved`
          : 'Natural-language queries completed',
      icon: <Sparkles className="w-[18px] h-[18px]" aria-hidden="true" />,
      tone: 'primary',
    },
    {
      label: 'Charts Generated',
      value: chartsCount,
      description: `${activeDatasetCharts} active dataset · ${historyChartCount} from AI queries`,
      icon: <BarChart2 className="w-[18px] h-[18px]" aria-hidden="true" />,
      tone: 'secondary',
    },
  ];

  return (
    <div className="flex flex-col gap-5 lg:gap-6 min-w-0">
      {/* A. Welcome Section */}
      <section className="bg-surface border border-border rounded-xl p-5 lg:p-6 shadow-xs flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
        <div className="flex flex-col gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="primary" className="font-mono max-w-full">
              <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">Active dataset: {activeDataset.name}</span>
            </Badge>
            {activeDataset.isSample ? (
              <Badge tone="warning">Sample Dataset</Badge>
            ) : (
              <Badge tone="success">Uploaded Dataset</Badge>
            )}
          </div>
          <h1 className="text-headline-lg text-on-surface text-balance mt-0.5">
            Welcome to DataPilot AI
          </h1>
          <p className="text-body-md sm:text-body-lg text-on-surface-muted max-w-prose">
            Your AI-Powered Data Analytics Assistant. Query revenue drivers, inspect dataset quality, and export executive reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            variant="icon"
            onClick={() => void refreshWorkspace()}
            disabled={workspaceLoading}
            title="Refresh workspace metrics"
            aria-label="Refresh workspace metrics"
            className="min-h-[40px] min-w-[40px]"
          >
            <RefreshCw className={`w-4 h-4 ${workspaceLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
          </Button>
          <Button variant="primary" onClick={() => setRoute('ai-analyst')} className="min-h-[40px]">
            <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />
            Ask AI Analyst
          </Button>
          <Button variant="secondary" onClick={() => setRoute('data-workspace')} className="min-h-[40px]">
            <Database className="w-4 h-4 text-on-surface-muted shrink-0" aria-hidden="true" />
            Manage Dataset
          </Button>
        </div>
      </section>

      {/* B. Four KPI Cards (All computed dynamically from active dataset & history) */}
      <section
        aria-label="Workspace metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 lg:gap-5 items-stretch"
      >
        {kpiCards.map((kpi) => {
          const iconTone =
            kpi.tone === 'secondary'
              ? 'bg-secondary-container text-on-secondary-container border-secondary/25'
              : 'bg-primary-container text-on-primary-container border-indigo/25';
          return (
            <article
              key={kpi.label}
              className="bg-surface border border-border rounded-xl p-5 shadow-xs flex flex-col justify-between gap-3.5 min-h-[132px] h-full transition-colors duration-150 hover:border-indigo/40"
            >
              <header className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-xs font-medium text-on-surface-muted truncate">{kpi.label}</h2>
                  <p className="text-[26px] lg:text-[30px] leading-tight font-bold tracking-tight text-on-surface tabular-nums mt-1.5">
                    {kpi.value}
                  </p>
                </div>
                <div
                  className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 ${iconTone}`}
                >
                  {kpi.icon}
                </div>
              </header>
              <p className="text-xs leading-relaxed text-on-surface-muted">{kpi.description}</p>
            </article>
          );
        })}
      </section>

      {/* C. Analytics Charts Row */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch">
        <Card className="lg:col-span-7 flex flex-col justify-between gap-4 shadow-xs min-w-0 overflow-hidden">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-headline-md text-on-surface truncate">{trendTitle}</h2>
              <p className="text-xs text-on-surface-muted mt-1 leading-relaxed truncate" title={trendSubtitle}>
                {trendSubtitle}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {latestPeriodDelta && (
                <span
                  className={`text-xs font-medium tabular-nums ${
                    latestPeriodDelta.pct >= 0
                      ? 'text-on-success-container'
                      : 'text-on-error-container'
                  }`}
                  title={`Computed from ${analytics.monthCol ?? 'period'} totals`}
                >
                  {latestPeriodDelta.periodLabel}: {latestPeriodDelta.formatted}
                </span>
              )}
              <Badge tone="neutral" dot>
                {primaryMetricName}
              </Badge>
            </div>
          </header>
          <DynamicChart
            type="line"
            data={analytics.monthlyTrend}
            height={240}
            valuePrefix={isCurrencyMetric ? '$' : ''}
            tooltipLabel={primaryMetricName}
            lineColor="#6366F1"
          />
        </Card>

        <Card className="lg:col-span-5 flex flex-col justify-between gap-4 shadow-xs min-w-0 overflow-hidden">
          <header className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-headline-md text-on-surface truncate">{categoryTitle}</h2>
              <p
                className="text-xs text-on-surface-muted mt-1 leading-relaxed truncate"
                title={`Top groups in ${activeDataset.name}`}
              >
                Top groups in {activeDataset.name}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setRoute('visualizations')}
              className="text-xs font-medium text-on-primary-container hover:underline whitespace-nowrap cursor-pointer shrink-0 pt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo rounded"
            >
              Explore
            </button>
          </header>
          <DynamicChart
            type="bar"
            data={analytics.salesByCategory}
            height={240}
            valuePrefix={isCurrencyMetric ? '$' : ''}
            tooltipLabel={primaryMetricName}
          />
        </Card>
      </section>

      {/* D. Dataset Overview, Recent Analysis Activity, Quick Actions */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-4 lg:gap-5 items-stretch">
        <Card className="lg:col-span-4 flex flex-col gap-3.5 shadow-xs min-w-0">
          <header className="flex items-center justify-between gap-2 pb-0.5">
            <h2 className="text-headline-md text-on-surface">Dataset Overview</h2>
            <Badge tone={isHealthy ? 'success' : 'warning'} className="gap-1.5">
              {isHealthy ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
              <span>{isHealthy ? 'Healthy' : 'Review'}</span>
            </Badge>
          </header>
          <dl className="divide-y divide-border text-body-md">
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">Active File</dt>
              <dd
                className="font-mono text-[13px] font-medium text-on-surface truncate text-right min-w-0"
                title={activeDataset.name}
              >
                {activeDataset.name}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">Format</dt>
              <dd className="text-[13px] font-medium text-on-surface text-right">{activeDataset.format}</dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">Uploaded</dt>
              <dd className="text-[13px] font-medium text-on-surface tabular-nums text-right">
                {activeDataset.uploadedAt}
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">Dimensions</dt>
              <dd className="text-[13px] font-medium text-on-surface tabular-nums text-right">
                {activeDataset.displayRowCount.toLocaleString()} rows × {activeDataset.columns.length} cols
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">Quality Issues</dt>
              <dd
                className={`text-[13px] tabular-nums font-medium text-right ${
                  isHealthy ? 'text-on-success-container' : 'text-on-warning-container'
                }`}
              >
                {activeDataset.missingCells} nulls · {activeDataset.duplicateRows} dupes
              </dd>
            </div>
            <div className="py-2.5 flex items-center justify-between gap-4">
              <dt className="text-xs font-medium text-on-surface-muted shrink-0">AI Engine</dt>
              <dd
                className={`inline-flex items-center gap-1.5 text-[13px] truncate min-w-0 text-right ${aiConnection.tone}`}
                title={aiConnection.detail}
              >
                <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${aiConnection.dotClass}`} aria-hidden="true" />
                <span className="truncate">{aiConnection.label}</span>
              </dd>
            </div>
          </dl>
        </Card>

        <Card className="lg:col-span-5 flex flex-col gap-3.5 shadow-xs min-w-0">
          <header className="flex items-center justify-between gap-2 pb-0.5">
            <h2 className="text-headline-md text-on-surface">Recent Analysis Activity</h2>
            <button
              type="button"
              onClick={() => setRoute('analysis-history')}
              className="text-xs font-medium text-on-primary-container hover:underline whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo rounded"
            >
              View all
            </button>
          </header>
          {recentActivity.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-6 gap-3">
              <p className="text-body-md text-on-surface-muted max-w-xs">
                No recent analyses yet. Run a question in AI Analyst to track verified activity here.
              </p>
              <Button size="sm" variant="secondary" onClick={() => setRoute('ai-analyst')}>
                Start Analysis
              </Button>
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {recentActivity.map((item) => {
                const Icon =
                  item.category === 'trend'
                    ? TrendingUp
                    : item.category === 'margin'
                      ? Percent
                      : Sparkles;
                const isSampleEntry = item.messages.some((m) => m.isSamplePreview);
                const hasErrorMessage = item.messages.some((m) => m.isError);
                const verificationStatus = item.verification?.status;

                let badgeLabel: 'Verified' | 'Failed' | 'Pending' | 'Sample';
                let badgeTone: 'success' | 'error' | 'warning' | 'neutral';

                if (isSampleEntry) {
                  badgeLabel = 'Sample';
                  badgeTone = 'neutral';
                } else if (verificationStatus === 'Unsupported' || hasErrorMessage) {
                  badgeLabel = 'Failed';
                  badgeTone = 'error';
                } else if (verificationStatus === 'Partial') {
                  badgeLabel = 'Pending';
                  badgeTone = 'warning';
                } else if (verificationStatus === 'Verified' || item.status === 'Completed') {
                  badgeLabel = 'Verified';
                  badgeTone = 'success';
                } else {
                  badgeLabel = 'Pending';
                  badgeTone = 'warning';
                }

                const StatusIcon =
                  badgeLabel === 'Verified'
                    ? CheckCircle2
                    : badgeLabel === 'Failed'
                      ? XCircle
                      : badgeLabel === 'Pending'
                        ? Clock
                        : null;

                const matchesActiveDataset = item.datasetName === activeDataset.name;

                return (
                  <li key={item.id}>
                    <button
                      type="button"
                      onClick={() => openHistoryInAnalyst(item)}
                      className="w-full py-3 px-2.5 -mx-2.5 flex items-center justify-between gap-3 text-left hover:bg-surface-secondary/60 rounded-lg transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <div className="w-8 h-8 rounded-lg bg-surface-secondary border border-border flex items-center justify-center shrink-0">
                          <Icon
                            className={`w-4 h-4 ${item.category === 'trend' ? 'text-secondary' : 'text-indigo'}`}
                            aria-hidden="true"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p
                            className="text-sm font-medium text-on-surface leading-snug truncate"
                            title={item.question}
                          >
                            {item.question}
                          </p>
                          <p className="text-xs text-on-surface-muted truncate mt-0.5 tabular-nums">
                            <span className="font-mono text-[11px]">{item.datasetName}</span>
                            {!matchesActiveDataset && (
                              <span className="text-on-surface-muted/80"> (historical)</span>
                            )}
                            <span aria-hidden="true"> · </span>
                            <span>{item.dateLabel}</span>
                          </p>
                        </div>
                      </div>
                      <Badge tone={badgeTone} className="gap-1">
                        {StatusIcon && <StatusIcon className="w-3 h-3 shrink-0" aria-hidden="true" />}
                        <span>{badgeLabel}</span>
                      </Badge>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="md:col-span-2 lg:col-span-3 flex flex-col gap-3.5 shadow-xs min-w-0">
          <header className="pb-0.5">
            <h2 className="text-headline-md text-on-surface">Quick Actions</h2>
          </header>
          <div className="grid grid-cols-1 sm:grid-cols-3 lg:grid-cols-1 gap-2.5 flex-1">
            <button
              type="button"
              onClick={() => setRoute('data-workspace')}
              className="group w-full min-h-[56px] bg-surface-secondary border border-border rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:border-indigo/60 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
            >
              <span className="flex items-center gap-3 min-w-0 text-left">
                <span className="w-8 h-8 rounded-md bg-surface border border-border flex items-center justify-center shrink-0">
                  <UploadCloud className="w-4 h-4 text-secondary" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-on-surface truncate">
                    Upload Dataset
                  </span>
                  <span className="block text-[11px] text-on-surface-muted truncate">
                    Import CSV or Excel files
                  </span>
                </span>
              </span>
              <ArrowRight
                className="w-4 h-4 text-on-surface-muted shrink-0 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => setRoute('ai-analyst')}
              className="group w-full min-h-[56px] bg-primary-container/60 border border-indigo/30 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:border-indigo/70 hover:bg-primary-container transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
            >
              <span className="flex items-center gap-3 min-w-0 text-left">
                <span className="w-8 h-8 rounded-md bg-surface border border-indigo/25 flex items-center justify-center shrink-0">
                  <MessageSquareCode className="w-4 h-4 text-indigo" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-on-surface truncate">
                    Open AI Analyst
                  </span>
                  <span className="block text-[11px] text-on-surface-muted truncate">
                    Ask natural-language queries
                  </span>
                </span>
              </span>
              <ArrowRight
                className="w-4 h-4 text-on-primary-container shrink-0 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => setRoute('reports')}
              className="group w-full min-h-[56px] bg-surface-secondary border border-border rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2.5 hover:border-indigo/60 transition-colors duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
            >
              <span className="flex items-center gap-3 min-w-0 text-left">
                <span className="w-8 h-8 rounded-md bg-surface border border-border flex items-center justify-center shrink-0">
                  <FileDown className="w-4 h-4 text-indigo" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-on-surface truncate">
                    View Reports
                  </span>
                  <span className="block text-[11px] text-on-surface-muted truncate">
                    Export PDF & executive briefs
                  </span>
                </span>
              </span>
              <ArrowRight
                className="w-4 h-4 text-on-surface-muted shrink-0 transition-transform duration-150 group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </button>
          </div>
        </Card>
      </section>
    </div>
  );
}
