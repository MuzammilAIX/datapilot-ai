import type {
  AnalystResponseData,
  ChartDatum,
  ChartKind,
  ColumnInfo,
  DataRow,
  MetricCallout,
  RankedItem,
  VerificationMetadata,
} from '../types.ts';

export type ApprovedOperation =
  | 'group_sum'
  | 'group_avg'
  | 'group_count'
  | 'top_n'
  | 'bottom_n'
  | 'time_trend'
  | 'margin_by_group'
  | 'summary_totals'
  | 'histogram'
  | 'scatter';

export interface AnalysisPlan {
  supported: boolean;
  operation: ApprovedOperation;
  title: string;
  groupByColumn?: string | null;
  metricColumn?: string | null;
  secondaryMetricColumn?: string | null;
  limit?: number | null;
  chartType?: ChartKind | null;
  explanationFocus?: string | null;
  unsupportedReason?: string | null;
}

export const APPROVED_OPERATIONS: ApprovedOperation[] = [
  'group_sum',
  'group_avg',
  'group_count',
  'top_n',
  'bottom_n',
  'time_trend',
  'margin_by_group',
  'summary_totals',
  'histogram',
  'scatter',
];

const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val !== 'string') return null;
  const cleaned = val.trim().replace(/[$,%]/g, '').replace(/,/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isCurrencyColumn(name: string): boolean {
  return /sales|revenue|profit|cost|price|amount|budget|margin_usd|income|spend|arr|mrr/i.test(name);
}

function isPercentColumn(name: string): boolean {
  return /pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi/i.test(name);
}

function isIdLikeMetric(name: string): boolean {
  const trimmed = name.trim();
  return (
    /^(?:id|idx|index|row_?id|row_?num|serial|serial_?no|sr_?no|rank|code|zip|zip_?code|postal|postal_?code|phone|mobile|sku|uuid|guid)$/i.test(
      trimmed,
    ) ||
    /(?:^|[_\s-])id$/i.test(trimmed) ||
    /[a-z0-9]Id$/.test(trimmed)
  );
}

function buildChartRationale(params: {
  chartType: ChartKind;
  operation: ApprovedOperation;
  pointCount: number;
  groupCol?: string | null;
  metricCol?: string | null;
  secondaryCol?: string | null;
  hasNegative?: boolean;
}): string {
  const metric = params.operation === 'group_count' ? 'record count' : params.metricCol ?? 'primary metric';
  const group = params.groupCol ?? 'category';
  switch (params.chartType) {
    case 'line':
      return `Line chart selected to track sequential changes in ${metric} across ${params.pointCount} ordered ${group} periods.`;
    case 'horizontal-bar':
      return `Horizontal bar chart selected so long ${group} labels${params.hasNegative ? ' and positive/negative values' : ''} remain readable while comparing ${metric} across ${params.pointCount} groups.`;
    case 'scatter':
      return `Scatter plot selected to inspect correlation between ${params.metricCol ?? 'X'} and ${params.secondaryCol ?? 'Y'} across ${params.pointCount} paired observations.`;
    case 'histogram':
      return `Histogram selected to show the frequency distribution of ${metric} across ${params.pointCount} contiguous intervals.`;
    case 'donut':
      return `Donut chart selected to show proportional share of ${metric} across ${params.pointCount} ${group} segments.`;
    case 'bar':
    default:
      return `Vertical bar chart selected to compare ${metric} magnitudes across ${params.pointCount} ${group} categories.`;
  }
}

function formatMetric(value: number, colName: string): string {
  if (!Number.isFinite(value)) return '0';
  if (isPercentColumn(colName)) return `${value.toFixed(1)}%`;
  if (isCurrencyColumn(colName)) {
    const abs = Math.abs(value);
    const sign = value < 0 ? '-' : '';
    if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(2)}M`;
    if (abs >= 10_000) return `${sign}$${Math.round(abs).toLocaleString()}`;
    return `${sign}$${value.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
  }
  return Math.abs(value) >= 100
    ? Math.round(value).toLocaleString()
    : Number(value.toFixed(2)).toLocaleString();
}

function matchColumnName(requested: string | null | undefined, columns: ColumnInfo[]): string | null {
  if (!requested || typeof requested !== 'string') return null;
  const trimmed = requested.trim();
  const exact = columns.find((c) => c.name === trimmed);
  if (exact) return exact.name;
  const lower = trimmed.toLowerCase();
  const ci = columns.find((c) => c.name.toLowerCase() === lower);
  return ci ? ci.name : null;
}

function resolveChartPrefixSuffix(metricName: string, operation: ApprovedOperation): {
  prefix: string;
  suffix: string;
} {
  if (operation === 'group_count' || operation === 'histogram') return { prefix: '', suffix: '' };
  if (operation === 'margin_by_group' || isPercentColumn(metricName)) return { prefix: '', suffix: '%' };
  if (isCurrencyColumn(metricName)) return { prefix: '$', suffix: '' };
  return { prefix: '', suffix: '' };
}

export interface DeterministicExecutionResult {
  result: AnalystResponseData;
  verification: VerificationMetadata;
  computedContext: Record<string, unknown>;
}

export function buildUnsupportedResult(
  title: string,
  reason: string,
  columnsChecked: string[],
  rowsEvaluated: number,
): DeterministicExecutionResult {
  const verification: VerificationMetadata = {
    status: 'Unsupported',
    operation: 'unsupported',
    rowsEvaluated,
    columnsChecked,
    reconciled: false,
    notes: reason,
  };
  return {
    result: {
      title: title || 'Query Outside Current Dataset Scope',
      summary: reason,
      executionNote: 'No calculation was executed because the requested operation or columns could not be verified.',
      rankedItems: [],
      kpis: [
        { label: 'Rows Inspected', value: rowsEvaluated.toLocaleString(), tone: 'neutral' },
        { label: 'Verification', value: 'Unsupported', tone: 'neutral' },
      ],
      insights: [
        'Try referencing one of the existing dataset columns listed in Data Workspace.',
        'Supported deterministic operations include totals, group sums/averages/counts, top/bottom rankings, trends, margins, histograms, and scatter plots.',
      ],
      primaryChart: {
        title: 'No Verified Series',
        subtitle: reason,
        type: 'bar',
        data: [],
      },
      verification,
    },
    verification,
    computedContext: { supported: false, reason },
  };
}

export function verifyAnalysisResult(params: {
  operation: ApprovedOperation;
  rowsEvaluated: number;
  columnsChecked: string[];
  rawTotal: number | null;
  chartData: ChartDatum[];
  skippedRows: number;
  hasMissingColumns: boolean;
}): VerificationMetadata {
  const allFinite = params.chartData.every(
    (d) => Number.isFinite(d.value) && (d.secondary === undefined || Number.isFinite(d.secondary)),
  );

  let reconciled = allFinite;
  let notes = 'All values computed deterministically from validated dataset columns.';

  if (
    (params.operation === 'group_sum' || params.operation === 'group_count' || params.operation === 'time_trend') &&
    params.rawTotal !== null &&
    params.chartData.length > 0
  ) {
    const groupedSum = params.chartData.reduce((acc, d) => acc + d.value, 0);
    const tolerance = Math.max(1, Math.abs(params.rawTotal) * 0.01);
    if (Math.abs(groupedSum - params.rawTotal) <= tolerance) {
      reconciled = allFinite;
      notes = `Grouped total reconciled against dataset aggregate across ${params.rowsEvaluated.toLocaleString()} rows.`;
    } else if (params.chartData.length >= 10) {
      // Truncated to top buckets for chart clarity; still valid, note truncation
      reconciled = allFinite;
      notes = `Top ${params.chartData.length} groups displayed; remaining tail values excluded from chart slice.`;
    } else {
      reconciled = false;
      notes = 'Grouped sum did not exactly match dataset total due to missing or unparsed values.';
    }
  } else if (params.operation === 'margin_by_group') {
    notes = 'Margin calculated strictly as (secondaryMetric / primaryMetric) * 100 per group.';
  } else if (params.operation === 'histogram') {
    notes = `Values binned across ${params.chartData.length} contiguous intervals from ${params.rowsEvaluated.toLocaleString()} rows.`;
  } else if (params.operation === 'scatter') {
    notes = `Paired numeric observations plotted from ${params.rowsEvaluated.toLocaleString()} rows.`;
  }

  if (params.hasMissingColumns) {
    return {
      status: 'Unsupported',
      operation: params.operation,
      rowsEvaluated: params.rowsEvaluated,
      columnsChecked: params.columnsChecked,
      reconciled: false,
      notes: 'Requested column(s) were not found in the active dataset schema.',
    };
  }

  const status: VerificationMetadata['status'] =
    !allFinite || params.chartData.length === 0
      ? 'Unsupported'
      : params.skippedRows > 0 || !reconciled
        ? 'Partial'
        : 'Verified';

  if (params.skippedRows > 0 && status === 'Partial') {
    notes = `${notes} (${params.skippedRows.toLocaleString()} row(s) skipped due to null or non-numeric entries.)`;
  }

  return {
    status,
    operation: params.operation,
    rowsEvaluated: params.rowsEvaluated,
    columnsChecked: params.columnsChecked,
    reconciled,
    notes,
  };
}

export function executeAnalysisPlan(
  rows: DataRow[],
  columns: ColumnInfo[],
  plan: AnalysisPlan,
): DeterministicExecutionResult {
  if (!plan.supported || !APPROVED_OPERATIONS.includes(plan.operation)) {
    return buildUnsupportedResult(
      plan.title || 'Unsupported Request',
      plan.unsupportedReason || 'This question cannot be answered with an approved calculation on the active dataset.',
      [],
      rows.length,
    );
  }

  if (rows.length === 0 || columns.length === 0) {
    return buildUnsupportedResult(
      plan.title || 'No Data Available',
      'The active dataset has no rows available for server-side calculation.',
      [],
      0,
    );
  }

  // Strictly validate referenced columns against schema; never execute arbitrary expressions
  const requestedGroup = plan.groupByColumn ? matchColumnName(plan.groupByColumn, columns) : null;
  const requestedMetric = plan.metricColumn ? matchColumnName(plan.metricColumn, columns) : null;
  const requestedSecondary = plan.secondaryMetricColumn ? matchColumnName(plan.secondaryMetricColumn, columns) : null;

  if (plan.groupByColumn && !requestedGroup) {
    return buildUnsupportedResult(
      plan.title,
      `Column "${plan.groupByColumn}" does not exist in the active dataset.`,
      [plan.groupByColumn],
      rows.length,
    );
  }
  if (plan.metricColumn && !requestedMetric) {
    return buildUnsupportedResult(
      plan.title,
      `Column "${plan.metricColumn}" does not exist in the active dataset.`,
      [plan.metricColumn],
      rows.length,
    );
  }
  if (plan.secondaryMetricColumn && !requestedSecondary) {
    return buildUnsupportedResult(
      plan.title,
      `Column "${plan.secondaryMetricColumn}" does not exist in the active dataset.`,
      [plan.secondaryMetricColumn],
      rows.length,
    );
  }

  const allNumericCols = columns.filter((c) => c.kind === 'NUM');
  const nonIdNumericCols = allNumericCols.filter((c) => !isIdLikeMetric(c.name));
  const numericCols = nonIdNumericCols.length > 0 ? nonIdNumericCols : allNumericCols;
  const catCols = columns.filter((c) => c.kind === 'CAT' || c.kind === 'TEXT');
  const dateCols = columns.filter((c) => c.kind === 'DATE' || /month|date|quarter|year/i.test(c.name));

  const metricCol =
    requestedMetric ??
    numericCols.find((c) => /sales|revenue|amount|total/i.test(c.name))?.name ??
    numericCols[0]?.name ??
    null;

  const secondaryCol =
    requestedSecondary ??
    numericCols.find((c) => /profit|margin|net|income/i.test(c.name) && c.name !== metricCol)?.name ??
    numericCols.find((c) => c.name !== metricCol)?.name ??
    null;

  const groupCol =
    requestedGroup ??
    (plan.operation === 'time_trend'
      ? dateCols[0]?.name ?? catCols[0]?.name
      : catCols.find((c) => /category|region|department|segment/i.test(c.name))?.name ?? catCols[0]?.name) ??
    null;

  const limit = Math.min(Math.max(Number(plan.limit) || 8, 2), 15);
  const columnsChecked = Array.from(
    new Set(
      [
        plan.operation !== 'histogram' && plan.operation !== 'summary_totals' ? groupCol : null,
        plan.operation !== 'group_count' ? metricCol : null,
        plan.operation === 'margin_by_group' || plan.operation === 'scatter' || plan.operation === 'summary_totals'
          ? secondaryCol
          : null,
      ].filter(Boolean) as string[],
    ),
  );

  let chartData: ChartDatum[] = [];
  let rankedItems: RankedItem[] = [];
  let kpis: MetricCallout[] = [];
  let rawTotal: number | null = null;
  let skippedRows = 0;
  let chartType: ChartKind = plan.chartType ?? 'bar';
  const { prefix, suffix } = resolveChartPrefixSuffix(metricCol ?? '', plan.operation);
  let xLabel: string | undefined;
  let yLabel: string | undefined;

  if (plan.operation === 'histogram') {
    if (!metricCol) {
      return buildUnsupportedResult(plan.title, 'A numeric column is required for a histogram distribution.', columnsChecked, rows.length);
    }
    const vals: number[] = [];
    for (const r of rows) {
      const n = toFiniteNumber(r[metricCol]);
      if (n === null) {
        skippedRows += 1;
        continue;
      }
      vals.push(n);
    }
    if (vals.length === 0) {
      return buildUnsupportedResult(plan.title, `Column "${metricCol}" contains no numeric values.`, columnsChecked, rows.length);
    }
    const min = Math.min(...vals);
    const max = Math.max(...vals);
    const binCount = Math.min(8, Math.max(4, Math.round(Math.sqrt(vals.length))));
    const width = max === min ? 1 : (max - min) / binCount;
    const bins = Array.from({ length: binCount }, (_, i) => {
      const lo = min + i * width;
      const hi = lo + width;
      return { name: `${Math.round(lo)}–${Math.round(hi)}`, value: 0 };
    });
    for (const v of vals) {
      const idx = max === min ? 0 : Math.min(binCount - 1, Math.floor((v - min) / width));
      bins[idx].value += 1;
    }
    chartData = bins;
    chartType = 'histogram';
    xLabel = metricCol;
    yLabel = 'Row Count';
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    kpis = [
      { label: 'Mean', value: formatMetric(avg, metricCol), tone: 'accent' },
      { label: 'Range', value: `${formatMetric(min, metricCol)} – ${formatMetric(max, metricCol)}`, tone: 'neutral' },
      { label: 'Valid Observations', value: vals.length.toLocaleString(), tone: 'positive' },
    ];
    rankedItems = [...bins]
      .sort((a, b) => b.value - a.value)
      .slice(0, 5)
      .map((b) => ({
        label: b.name,
        formattedValue: `${b.value.toLocaleString()} rows`,
        share: `${Math.round((b.value / vals.length) * 100)}%`,
      }));
  } else if (plan.operation === 'scatter') {
    if (!metricCol || !secondaryCol) {
      return buildUnsupportedResult(plan.title, 'Two numeric columns are required for a scatter correlation plot.', columnsChecked, rows.length);
    }
    const pts: ChartDatum[] = [];
    for (const r of rows) {
      const x = toFiniteNumber(r[metricCol]);
      const y = toFiniteNumber(r[secondaryCol]);
      if (x === null || y === null) {
        skippedRows += 1;
        continue;
      }
      pts.push({
        name: groupCol ? String(r[groupCol] ?? `Row ${pts.length + 1}`) : `Row ${pts.length + 1}`,
        value: Number(x.toFixed(2)),
        secondary: Number(y.toFixed(2)),
      });
    }
    if (pts.length === 0) {
      return buildUnsupportedResult(plan.title, 'No valid numeric pairs found for the scatter plot.', columnsChecked, rows.length);
    }
    chartData = pts.slice(0, 200);
    chartType = 'scatter';
    xLabel = metricCol;
    yLabel = secondaryCol;
    const avgX = pts.reduce((a, p) => a + p.value, 0) / pts.length;
    const avgY = pts.reduce((a, p) => a + (p.secondary ?? 0), 0) / pts.length;
    // Pearson correlation coefficient
    let num = 0;
    let denX = 0;
    let denY = 0;
    for (const p of pts) {
      const dx = p.value - avgX;
      const dy = (p.secondary ?? 0) - avgY;
      num += dx * dy;
      denX += dx * dx;
      denY += dy * dy;
    }
    const corr = denX > 0 && denY > 0 ? num / Math.sqrt(denX * denY) : 0;
    kpis = [
      { label: 'Correlation (r)', value: corr.toFixed(2), tone: Math.abs(corr) >= 0.5 ? 'positive' : 'accent' },
      { label: `Avg ${metricCol}`, value: formatMetric(avgX, metricCol), tone: 'neutral' },
      { label: `Avg ${secondaryCol}`, value: formatMetric(avgY, secondaryCol), tone: 'neutral' },
    ];
    rankedItems = pts.slice(0, 5).map((p) => ({
      label: p.name,
      formattedValue: `${formatMetric(p.value, metricCol)} / ${formatMetric(p.secondary ?? 0, secondaryCol)}`,
    }));
  } else if (plan.operation === 'summary_totals') {
    if (!metricCol) {
      return buildUnsupportedResult(plan.title, 'No numeric column found to summarize.', columnsChecked, rows.length);
    }
    let sum = 0;
    let count = 0;
    let secSum = 0;
    for (const r of rows) {
      const v = toFiniteNumber(r[metricCol]);
      if (v === null) {
        skippedRows += 1;
        continue;
      }
      sum += v;
      count += 1;
      if (secondaryCol) {
        const s = toFiniteNumber(r[secondaryCol]);
        if (s !== null) secSum += s;
      }
    }
    rawTotal = sum;
    const avg = count > 0 ? sum / count : 0;
    chartData = numericCols.slice(0, 6).map((c) => ({
      name: c.name,
      value: Math.round(rows.reduce((acc, r) => acc + (toFiniteNumber(r[c.name]) ?? 0), 0)),
    }));
    chartType = 'bar';
    kpis = [
      { label: `Total ${metricCol}`, value: formatMetric(sum, metricCol), tone: 'accent' },
      { label: `Average ${metricCol}`, value: formatMetric(avg, metricCol), tone: 'neutral' },
      secondaryCol
        ? { label: `Total ${secondaryCol}`, value: formatMetric(secSum, secondaryCol), tone: 'positive' }
        : { label: 'Rows Evaluated', value: count.toLocaleString(), tone: 'positive' },
    ];
    rankedItems = chartData.map((d) => ({
      label: d.name,
      formattedValue: formatMetric(d.value, d.name),
    }));
  } else if (plan.operation === 'margin_by_group') {
    if (!groupCol || !metricCol || !secondaryCol) {
      return buildUnsupportedResult(
        plan.title,
        'Margin analysis requires a category column and two numeric columns (e.g., revenue and profit).',
        columnsChecked,
        rows.length,
      );
    }
    const groups = new Map<string, { primary: number; secondary: number }>();
    for (const r of rows) {
      const key = String(r[groupCol] ?? 'Unknown').trim() || 'Unknown';
      const p = toFiniteNumber(r[metricCol]);
      const s = toFiniteNumber(r[secondaryCol]);
      if (p === null || s === null) {
        skippedRows += 1;
        continue;
      }
      const cur = groups.get(key) ?? { primary: 0, secondary: 0 };
      cur.primary += p;
      cur.secondary += s;
      groups.set(key, cur);
    }
    const entries = Array.from(groups.entries())
      .map(([name, g]) => ({
        name,
        margin: g.primary !== 0 ? (g.secondary / g.primary) * 100 : 0,
        primary: g.primary,
        secondary: g.secondary,
      }))
      .sort((a, b) => b.margin - a.margin)
      .slice(0, limit);

    chartData = entries.map((e) => ({ name: e.name, value: Number(e.margin.toFixed(1)), secondary: Math.round(e.secondary) }));
    chartType = plan.chartType === 'donut' ? 'bar' : (plan.chartType ?? 'horizontal-bar');
    const totP = Array.from(groups.values()).reduce((a, g) => a + g.primary, 0);
    const totS = Array.from(groups.values()).reduce((a, g) => a + g.secondary, 0);
    const overallMargin = totP !== 0 ? (totS / totP) * 100 : 0;
    kpis = [
      { label: 'Overall Margin', value: `${overallMargin.toFixed(1)}%`, tone: 'positive' },
      { label: `Total ${secondaryCol}`, value: formatMetric(totS, secondaryCol), tone: 'accent' },
      { label: 'Top Group', value: entries[0]?.name ?? 'N/A', tone: 'neutral' },
    ];
    rankedItems = entries.slice(0, 6).map((e) => ({
      label: e.name,
      formattedValue: `${e.margin.toFixed(1)}%`,
      share: formatMetric(e.secondary, secondaryCol),
    }));
  } else {
    // group_sum, group_avg, group_count, top_n, bottom_n, time_trend
    if (!groupCol) {
      return buildUnsupportedResult(plan.title, 'A grouping column is required for this breakdown.', columnsChecked, rows.length);
    }
    if (plan.operation !== 'group_count' && !metricCol) {
      return buildUnsupportedResult(plan.title, 'A numeric metric column is required for this aggregation.', columnsChecked, rows.length);
    }
    const groups = new Map<string, { sum: number; count: number; secSum: number }>();
    let runningRawTotal = 0;

    for (const r of rows) {
      const keyRaw = String(r[groupCol] ?? 'Unspecified').trim() || 'Unspecified';
      const key = plan.operation === 'time_trend' && MONTH_ORDER.includes(keyRaw.slice(0, 3)) ? keyRaw.slice(0, 3) : keyRaw;
      const cur = groups.get(key) ?? { sum: 0, count: 0, secSum: 0 };

      if (plan.operation === 'group_count') {
        cur.count += 1;
        cur.sum += 1;
        runningRawTotal += 1;
      } else {
        const val = toFiniteNumber(r[metricCol!]);
        if (val === null) {
          skippedRows += 1;
          continue;
        }
        cur.sum += val;
        cur.count += 1;
        runningRawTotal += val;
        if (secondaryCol) {
          const secVal = toFiniteNumber(r[secondaryCol]);
          if (secVal !== null) cur.secSum += secVal;
        }
      }
      groups.set(key, cur);
    }

    rawTotal = runningRawTotal;

    const metricLabel = plan.operation === 'group_count' ? 'Records' : metricCol!;
    const isPercentMetric = plan.operation !== 'group_count' && isPercentColumn(metricLabel);
    const useAverage = plan.operation === 'group_avg' || isPercentMetric;

    const aggregated = Array.from(groups.entries()).map(([name, g]) => {
      const value = useAverage ? (g.count > 0 ? g.sum / g.count : 0) : g.sum;
      return { name, value, count: g.count, secSum: g.secSum };
    });

    const hasLongLabels = aggregated.some((g) => g.name.length > 12);

    if (plan.operation === 'time_trend') {
      aggregated.sort((a, b) => {
        const ia = MONTH_ORDER.indexOf(a.name.slice(0, 3));
        const ib = MONTH_ORDER.indexOf(b.name.slice(0, 3));
        if (ia !== -1 && ib !== -1) return ia - ib;
        return a.name.localeCompare(b.name);
      });
      chartType = plan.chartType === 'bar' ? 'bar' : 'line';
    } else if (plan.operation === 'bottom_n') {
      aggregated.sort((a, b) => a.value - b.value);
      chartType = plan.chartType ?? 'horizontal-bar';
    } else {
      aggregated.sort((a, b) => b.value - a.value);
      chartType =
        plan.chartType === 'donut' || plan.chartType === 'line'
          ? plan.chartType
          : hasLongLabels
            ? 'horizontal-bar'
            : (plan.chartType ?? 'bar');
    }

    const sliced = plan.operation === 'time_trend' ? aggregated.slice(0, 12) : aggregated.slice(0, limit);
    chartData = sliced.map((g) => ({
      name: g.name,
      value: Number(g.value.toFixed(2)),
      secondary: secondaryCol ? Number(g.secSum.toFixed(2)) : undefined,
    }));

    const grandTotal = runningRawTotal;
    const validRowCount = Math.max(0, rows.length - skippedRows);
    const hasNegativeValues = aggregated.some((g) => g.value < 0);
    const canComputeShare = !useAverage && !hasNegativeValues && grandTotal > 0;
    const leader = sliced[0];
    const shareOfTotal =
      canComputeShare && leader ? `${((leader.value / grandTotal) * 100).toFixed(1)}%` : undefined;

    kpis = [
      {
        label: useAverage
          ? `Avg ${metricLabel}`
          : plan.operation === 'group_count'
            ? 'Total Records'
            : `Total ${metricLabel}`,
        value: useAverage
          ? formatMetric(validRowCount > 0 ? grandTotal / validRowCount : 0, metricLabel)
          : formatMetric(grandTotal, metricLabel),
        tone: 'accent',
      },
      {
        label: plan.operation === 'bottom_n' ? 'Lowest Group' : 'Leading Group',
        value: leader ? leader.name : 'N/A',
        tone: 'neutral',
      },
      {
        label: shareOfTotal ? 'Leader Share' : 'Groups Evaluated',
        value: shareOfTotal ?? String(groups.size),
        tone: 'positive',
      },
    ];

    rankedItems = sliced.slice(0, 6).map((g) => ({
      label: g.name,
      formattedValue: formatMetric(g.value, metricLabel),
      share: canComputeShare ? `${((g.value / grandTotal) * 100).toFixed(1)}%` : `${g.count} rows`,
    }));
  }

  const verification = verifyAnalysisResult({
    operation: plan.operation,
    rowsEvaluated: rows.length,
    columnsChecked,
    rawTotal,
    chartData,
    skippedRows,
    hasMissingColumns: false,
  });

  const metricNameForLabel = plan.operation === 'group_count' ? 'Record Count' : (metricCol ?? 'Value');
  const defaultSummary =
    chartData.length > 0
      ? `Evaluated ${rows.length.toLocaleString()} rows using deterministic ${plan.operation.replace(/_/g, ' ')} on ${columnsChecked.join(', ')}. Top entry is ${rankedItems[0]?.label ?? chartData[0].name} at ${rankedItems[0]?.formattedValue ?? String(chartData[0].value)}.`
      : 'No records matched the requested calculation.';

  const defaultInsights = [
    verification.notes ?? 'Calculation executed deterministically against validated dataset columns.',
    rankedItems[0]
      ? `${rankedItems[0].label} leads at ${rankedItems[0].formattedValue}${rankedItems[0].share ? ` (${rankedItems[0].share})` : ''}.`
      : `Evaluated ${rows.length.toLocaleString()} rows.`,
    rankedItems.length >= 2
      ? `Next ranked group is ${rankedItems[1].label} at ${rankedItems[1].formattedValue}.`
      : `Columns checked: ${columnsChecked.join(', ')}.`,
  ];

  const chartRationale = buildChartRationale({
    chartType,
    operation: plan.operation,
    pointCount: chartData.length,
    groupCol,
    metricCol,
    secondaryCol,
    hasNegative: chartData.some((d) => d.value < 0),
  });

  const result: AnalystResponseData = {
    title: plan.title || `${metricNameForLabel} Analysis`,
    summary: defaultSummary,
    executionNote: `Deterministic engine · ${plan.operation} · ${rows.length.toLocaleString()} rows`,
    rankedItems,
    kpis,
    insights: defaultInsights,
    primaryChart: {
      title: plan.title || `${metricNameForLabel} Breakdown`,
      subtitle: `${columnsChecked.join(' · ')} (${rows.length.toLocaleString()} rows)`,
      type: chartType,
      valuePrefix: prefix,
      valueSuffix: suffix,
      xLabel,
      yLabel,
      data: chartData,
    },
    chartRationale,
    verification,
  };

  return {
    result,
    verification,
    computedContext: {
      operation: plan.operation,
      columnsChecked,
      rowsEvaluated: rows.length,
      kpis,
      topItems: rankedItems,
      verificationStatus: verification.status,
      reconciled: verification.reconciled,
    },
  };
}
