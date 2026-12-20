export const APPROVED_OPERATIONS = [
  'group_sum',
  'group_avg',
  'group_count',
  'top_n',
  'bottom_n',
  'time_trend',
  'margin_by_group',
  'summary_totals',
  'dataset_summary',
  'compare_columns',
  'histogram',
  'scatter',
];

const MONTH_ORDER = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

const CURRENCY_RE = /sales|revenue|profit|cost|price|amount|budget|margin_usd|income|spend|arr|mrr/i;
const PERCENT_RE = /pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi/i;
const ID_EXACT_RE =
  /^(?:id|idx|index|row_?id|row_?num|serial|serial_?no|sr_?no|rank|code|zip|zip_?code|postal|postal_?code|phone|mobile|sku|uuid|guid)$/i;
const ID_SUFFIX_RE = /(?:^|[_\s-])id$/i;
const ID_CAMEL_RE = /[a-z0-9]Id$/;
const DATE_COL_RE = /month|date|quarter|year/i;

export interface EngineColumn {
  name: string;
  dtype: string;
  kind: string;
  missing?: number;
  uniqueCount?: number;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === 'boolean' || val === null || val === undefined) return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  if (typeof val !== 'string') return null;
  const cleaned = val.trim().replace(/[$,%]/g, '');
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function isCurrencyColumn(name: string): boolean {
  return CURRENCY_RE.test(name || '');
}

function isPercentColumn(name: string): boolean {
  return PERCENT_RE.test(name || '');
}

function isIdLikeMetric(name: string): boolean {
  const trimmed = (name || '').trim();
  return ID_EXACT_RE.test(trimmed) || ID_SUFFIX_RE.test(trimmed) || ID_CAMEL_RE.test(trimmed);
}

function roundClean(val: number, digits = 2): number {
  const factor = 10 ** digits;
  const r = Math.round(val * factor) / factor;
  return Number.isInteger(r) ? Math.trunc(r) : r;
}

function formatMetric(value: number, colName: string): string {
  if (!Number.isFinite(value)) return '0';
  if (isPercentColumn(colName)) return `${value.toFixed(1)}%`;
  if (isCurrencyColumn(colName)) {
    const absV = Math.abs(value);
    const sign = value < 0 ? '-' : '';
    if (absV >= 1_000_000) return `${sign}$${(absV / 1_000_000).toFixed(2)}M`;
    if (absV >= 10_000) return `${sign}$${Math.round(absV).toLocaleString('en-US')}`;
    if (Number.isInteger(value)) return `${sign}$${Math.round(absV).toLocaleString('en-US')}`;
    return `${sign}$${absV.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).replace(/\.?0+$/, '')}`;
  }
  if (Math.abs(value) >= 100) return Math.round(value).toLocaleString('en-US');
  const rounded = Math.round(value * 100) / 100;
  return rounded.toLocaleString('en-US');
}

function matchColumnName(requested: unknown, columns: EngineColumn[]): string | null {
  if (!requested || typeof requested !== 'string') return null;
  const trimmed = requested.trim();
  for (const col of columns) {
    if (col.name === trimmed) return trimmed;
  }
  const lower = trimmed.toLowerCase();
  for (const col of columns) {
    if (col.name.toLowerCase() === lower) return col.name;
  }
  return null;
}

function resolveChartPrefixSuffix(metricName: string, operation: string): [string, string] {
  if (operation === 'group_count' || operation === 'histogram') return ['', ''];
  if (operation === 'margin_by_group' || isPercentColumn(metricName)) return ['', '%'];
  if (isCurrencyColumn(metricName)) return ['$', ''];
  return ['', ''];
}

function buildChartRationale(
  chartType: string,
  operation: string,
  pointCount: number,
  groupCol: string | null,
  metricCol: string | null,
  secondaryCol: string | null,
  hasNegative = false,
): string {
  const metric = operation === 'group_count' ? 'record count' : metricCol || 'primary metric';
  const group = groupCol || 'category';
  if (chartType === 'line') {
    return `Line chart selected to track sequential changes in ${metric} across ${pointCount} ordered ${group} periods.`;
  }
  if (chartType === 'horizontal-bar') {
    const extra = hasNegative ? ' and positive/negative values' : '';
    return `Horizontal bar chart selected so long ${group} labels${extra} remain readable while comparing ${metric} across ${pointCount} groups.`;
  }
  if (chartType === 'scatter') {
    return `Scatter plot selected to inspect correlation between ${metricCol || 'X'} and ${secondaryCol || 'Y'} across ${pointCount} paired observations.`;
  }
  if (chartType === 'histogram') {
    return `Histogram selected to show the frequency distribution of ${metric} across ${pointCount} contiguous intervals.`;
  }
  if (chartType === 'donut') {
    return `Donut chart selected to show proportional share of ${metric} across ${pointCount} ${group} segments.`;
  }
  return `Vertical bar chart selected to compare ${metric} magnitudes across ${pointCount} ${group} categories.`;
}

export interface AnalysisExecution {
  result: {
    title: string;
    summary: string;
    executionNote: string;
    rankedItems: Array<{ label: string; formattedValue: string; share?: string }>;
    kpis: Array<{ label: string; value: string; tone: string }>;
    insights: string[];
    primaryChart: {
      title: string;
      subtitle: string;
      type: string;
      valuePrefix?: string;
      valueSuffix?: string;
      xLabel?: string;
      yLabel?: string;
      data: Array<{ name: string; value: number; secondary?: number }>;
    };
    secondaryChart?: {
      title: string;
      subtitle: string;
      type: string;
      valuePrefix?: string;
      valueSuffix?: string;
      xLabel?: string;
      yLabel?: string;
      data: Array<{ name: string; value: number; secondary?: number }>;
    };
    chartRationale?: string;
    verification: {
      status: string;
      operation: string;
      rowsEvaluated: number;
      columnsChecked: string[];
      reconciled: boolean;
      notes: string;
      executionTrace?: Array<Record<string, unknown>>;
      responseTimeMs?: number;
    };
  };
  verification: {
    status: string;
    operation: string;
    rowsEvaluated: number;
    columnsChecked: string[];
    reconciled: boolean;
    notes: string;
  };
  computedContext: Record<string, unknown>;
}

export function buildUnsupportedResult(
  title: string,
  reason: string,
  columnsChecked: string[],
  rowsEvaluated: number,
): AnalysisExecution {
  const verification = {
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
      executionNote:
        'No calculation was executed because the requested operation or columns could not be verified.',
      rankedItems: [],
      kpis: [
        { label: 'Rows Inspected', value: rowsEvaluated.toLocaleString('en-US'), tone: 'neutral' },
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

function medianOf(sortedVals: number[]): number {
  if (sortedVals.length === 0) return 0;
  const mid = Math.floor(sortedVals.length / 2);
  if (sortedVals.length % 2 === 1) return sortedVals[mid];
  return (sortedVals[mid - 1] + sortedVals[mid]) / 2;
}

function rowWord(count: number): string {
  return count === 1 ? '1 row' : `${count.toLocaleString('en-US')} rows`;
}

function verifyAnalysisResult(params: {
  operation: string;
  rowsEvaluated: number;
  columnsChecked: string[];
  rawTotal: number | null;
  fullGroupedSum?: number | null;
  totalGroups?: number;
  chartData: Array<{ name: string; value: number; secondary?: number }>;
  skippedRows: number;
}): AnalysisExecution['verification'] {
  const allFinite = params.chartData.every(
    (d) => Number.isFinite(d.value) && (d.secondary === undefined || Number.isFinite(d.secondary)),
  );
  let reconciled = allFinite;
  let notes = 'All values computed deterministically from validated dataset columns.';

  if (
    ['group_sum', 'group_count', 'time_trend'].includes(params.operation) &&
    params.rawTotal !== null &&
    params.chartData.length > 0
  ) {
    const groupedSum =
      params.fullGroupedSum !== undefined && params.fullGroupedSum !== null
        ? params.fullGroupedSum
        : params.chartData.reduce((acc, d) => acc + d.value, 0);
    const tolerance = Math.max(1.0, Math.abs(params.rawTotal) * 0.01);
    const totalGroups = params.totalGroups ?? params.chartData.length;
    if (Math.abs(groupedSum - params.rawTotal) <= tolerance) {
      reconciled = allFinite;
      if (totalGroups > params.chartData.length) {
        notes = `Reconciled across all ${totalGroups} groups (${rowWord(params.rowsEvaluated)}); showing top ${params.chartData.length} in chart.`;
      } else {
        notes = `Grouped total reconciled across all ${totalGroups} groups (${rowWord(params.rowsEvaluated)}).`;
      }
    } else {
      reconciled = false;
      notes = 'Grouped sum did not exactly match dataset total due to missing or unparsed values.';
    }
  } else if (params.operation === 'group_avg') {
    const totalGroups = params.totalGroups ?? params.chartData.length;
    notes =
      totalGroups > params.chartData.length
        ? `Averages computed across all ${totalGroups} groups (${rowWord(params.rowsEvaluated)}); showing top ${params.chartData.length} in chart.`
        : `Averages computed across all ${totalGroups} groups (${rowWord(params.rowsEvaluated)}).`;
  } else if (params.operation === 'dataset_summary') {
    notes = `Profiled all ${params.columnsChecked.length} schema columns across ${rowWord(params.rowsEvaluated)}.`;
  } else if (params.operation === 'compare_columns') {
    notes = `Computed side-by-side distribution, delta, and Pearson correlation across ${rowWord(params.rowsEvaluated)}.`;
  } else if (params.operation === 'margin_by_group') {
    notes = 'Margin calculated strictly as (secondaryMetric / primaryMetric) * 100 per group.';
  } else if (params.operation === 'histogram') {
    notes = `Values binned across ${params.chartData.length} contiguous intervals from ${rowWord(params.rowsEvaluated)}.`;
  } else if (params.operation === 'scatter') {
    notes = `Paired numeric observations plotted from ${rowWord(params.rowsEvaluated)}.`;
  }

  let status: string;
  if (!allFinite || params.chartData.length === 0) {
    status = 'Unsupported';
  } else if (params.skippedRows > 0 || !reconciled) {
    status = 'Partial';
  } else {
    status = 'Verified';
  }

  if (params.skippedRows > 0 && status === 'Partial') {
    notes = `${notes} (${params.skippedRows.toLocaleString('en-US')} row(s) skipped due to null or non-numeric entries.)`;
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
  rows: Array<Record<string, unknown>>,
  columns: EngineColumn[],
  plan: Record<string, unknown>,
): AnalysisExecution {
  const operation = String(plan.operation ?? '');
  const title = String(plan.title ?? '');
  if (!plan.supported || !APPROVED_OPERATIONS.includes(operation)) {
    return buildUnsupportedResult(
      title || 'Unsupported Request',
      String(
        plan.unsupportedReason ||
          'This question cannot be answered with an approved calculation on the active dataset.',
      ),
      [],
      rows.length,
    );
  }
  if (rows.length === 0 || columns.length === 0) {
    return buildUnsupportedResult(
      title || 'No Data Available',
      'The active dataset has no rows available for server-side calculation.',
      [],
      0,
    );
  }

  const reqGroupRaw = plan.groupByColumn;
  const reqMetricRaw = plan.metricColumn;
  const reqSecondaryRaw = plan.secondaryMetricColumn;

  const requestedGroup = reqGroupRaw ? matchColumnName(reqGroupRaw, columns) : null;
  const requestedMetric = reqMetricRaw ? matchColumnName(reqMetricRaw, columns) : null;
  const requestedSecondary = reqSecondaryRaw ? matchColumnName(reqSecondaryRaw, columns) : null;

  if (reqGroupRaw && !requestedGroup) {
    return buildUnsupportedResult(
      title,
      `Column "${String(reqGroupRaw)}" does not exist in the active dataset.`,
      [String(reqGroupRaw)],
      rows.length,
    );
  }
  if (reqMetricRaw && !requestedMetric) {
    return buildUnsupportedResult(
      title,
      `Column "${String(reqMetricRaw)}" does not exist in the active dataset.`,
      [String(reqMetricRaw)],
      rows.length,
    );
  }
  if (reqSecondaryRaw && !requestedSecondary) {
    return buildUnsupportedResult(
      title,
      `Column "${String(reqSecondaryRaw)}" does not exist in the active dataset.`,
      [String(reqSecondaryRaw)],
      rows.length,
    );
  }

  const allNumeric = columns.filter((c) => c.kind === 'NUM');
  const nonIdNumeric = allNumeric.filter((c) => !isIdLikeMetric(c.name));
  const numericCols = nonIdNumeric.length > 0 ? nonIdNumeric : allNumeric;
  const catCols = columns.filter((c) => c.kind === 'CAT' || c.kind === 'TEXT');
  const dateCols = columns.filter((c) => c.kind === 'DATE' || DATE_COL_RE.test(c.name));

  let metricCol = requestedMetric;
  if (!metricCol) {
    metricCol =
      numericCols.find((c) => /sales|revenue|amount|total/i.test(c.name))?.name ??
      numericCols[0]?.name ??
      null;
  }

  let secondaryCol = requestedSecondary;
  if (!secondaryCol) {
    secondaryCol =
      numericCols.find((c) => c.name !== metricCol && /profit|margin|net|income/i.test(c.name))
        ?.name ??
      numericCols.find((c) => c.name !== metricCol)?.name ??
      null;
  }

  let groupCol = requestedGroup;
  if (!groupCol) {
    if (operation === 'time_trend') {
      groupCol = dateCols[0]?.name ?? catCols[0]?.name ?? null;
    } else {
      groupCol =
        catCols.find((c) => /category|region|department|segment/i.test(c.name))?.name ??
        catCols[0]?.name ??
        null;
    }
  }

  const rawLimit = Number(plan.limit);
  const explicitRanking = Boolean(plan.explicitLimit) || operation === 'top_n' || operation === 'bottom_n';
  const limit = explicitRanking
    ? Math.min(Math.max(Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 10, 2), 25)
    : 20;

  const columnsChecked: string[] = [];
  const pushCol = (c: string | null) => {
    if (c && !columnsChecked.includes(c)) columnsChecked.push(c);
  };
  if (operation === 'dataset_summary') {
    for (const c of columns) pushCol(c.name);
  } else if (operation === 'compare_columns') {
    pushCol(metricCol);
    pushCol(secondaryCol);
  } else {
    if (operation !== 'histogram' && operation !== 'summary_totals') pushCol(groupCol);
    if (operation !== 'group_count') pushCol(metricCol);
    if (['margin_by_group', 'scatter', 'summary_totals'].includes(operation)) pushCol(secondaryCol);
  }

  let chartData: Array<{ name: string; value: number; secondary?: number }> = [];
  let secondaryChart: AnalysisExecution['result']['secondaryChart'] = undefined;
  let rankedItems: Array<{ label: string; formattedValue: string; share?: string }> = [];
  let kpis: Array<{ label: string; value: string; tone: string }> = [];
  let rawTotal: number | null = null;
  let fullGroupedSum: number | null = null;
  let totalGroups: number | undefined = undefined;
  let skippedRows = 0;
  let chartType = String(plan.chartType || 'bar');
  let customSummary: string | null = null;
  let customInsights: string[] | null = null;
  let extraContext: Record<string, unknown> = {};
  const [prefix, suffix] = resolveChartPrefixSuffix(
    operation === 'dataset_summary' || operation === 'compare_columns' ? '' : metricCol || '',
    operation,
  );
  let xLabel: string | undefined;
  let yLabel: string | undefined;

  if (operation === 'dataset_summary') {
    const totalCells = rows.length * columns.length;
    let missingCells = 0;
    const numericProfiles: Array<{
      name: string;
      count: number;
      missing: number;
      min: number;
      avg: number;
      median: number;
      max: number;
      sum: number;
    }> = [];
    const catProfiles: Array<{
      name: string;
      count: number;
      missing: number;
      uniqueCount: number;
      topValue: string;
      topCount: number;
      topValues: Array<{ name: string; value: number }>;
    }> = [];

    const colDigest: Array<{ label: string; formattedValue: string; share?: string }> = [];
    const insightList: string[] = [];

    for (const col of columns) {
      let colMissing = 0;
      if (col.kind === 'NUM') {
        const vals: number[] = [];
        for (const r of rows) {
          const n = toFiniteNumber(r[col.name]);
          if (n === null) colMissing += 1;
          else vals.push(n);
        }
        missingCells += colMissing;
        if (vals.length > 0) {
          const sorted = [...vals].sort((a, b) => a - b);
          const sum = vals.reduce((a, b) => a + b, 0);
          const avg = sum / vals.length;
          const med = medianOf(sorted);
          const minV = sorted[0];
          const maxV = sorted[sorted.length - 1];
          if (!isIdLikeMetric(col.name)) {
            numericProfiles.push({
              name: col.name,
              count: vals.length,
              missing: colMissing,
              min: roundClean(minV, 2),
              avg: roundClean(avg, 2),
              median: roundClean(med, 2),
              max: roundClean(maxV, 2),
              sum: roundClean(sum, 2),
            });
            insightList.push(
              `${col.name}: avg ${formatMetric(avg, col.name)}, range ${formatMetric(minV, col.name)}–${formatMetric(maxV, col.name)}, total ${formatMetric(sum, col.name)} (${vals.length} valid values).`,
            );
          }
          colDigest.push({
            label: `${col.name} (NUM)`,
            formattedValue: isIdLikeMetric(col.name)
              ? `${vals.length} IDs (${formatMetric(minV, col.name)}–${formatMetric(maxV, col.name)})`
              : `avg ${formatMetric(avg, col.name)} · ${formatMetric(minV, col.name)}–${formatMetric(maxV, col.name)}`,
            share: colMissing > 0 ? `${colMissing} missing` : '100% full',
          });
        }
      } else {
        const freq = new Map<string, number>();
        let validCount = 0;
        for (const r of rows) {
          const raw = r[col.name];
          const s = raw === null || raw === undefined ? '' : String(raw).trim();
          if (!s) {
            colMissing += 1;
            continue;
          }
          validCount += 1;
          freq.set(s, (freq.get(s) ?? 0) + 1);
        }
        missingCells += colMissing;
        const sortedFreq = Array.from(freq.entries()).sort((a, b) => b[1] - a[1]);
        const top = sortedFreq[0];
        catProfiles.push({
          name: col.name,
          count: validCount,
          missing: colMissing,
          uniqueCount: freq.size,
          topValue: top ? top[0] : 'N/A',
          topCount: top ? top[1] : 0,
          topValues: sortedFreq.slice(0, 12).map(([name, value]) => ({ name, value })),
        });
        if (top) {
          const pct = validCount > 0 ? ((top[1] / validCount) * 100).toFixed(1) : '0.0';
          insightList.push(
            `${col.name}: ${freq.size} unique values; top is "${top[0]}" (${top[1]} records, ${pct}%).`,
          );
        }
        colDigest.push({
          label: `${col.name} (${col.kind})`,
          formattedValue: top ? `${top[0]} (${top[1]})` : 'Empty',
          share: `${freq.size} unique`,
        });
      }
    }

    const completenessPct =
      totalCells > 0 ? (((totalCells - missingCells) / totalCells) * 100).toFixed(1) : '100.0';

    chartData = numericProfiles.slice(0, 12).map((p) => ({
      name: p.name,
      value: p.avg,
    }));
    chartType = 'horizontal-bar';
    if (chartData.length === 0 && catProfiles[0]?.topValues.length) {
      chartData = catProfiles[0].topValues;
      chartType = catProfiles[0].topValues.some((d) => d.name.length > 12) ? 'horizontal-bar' : 'bar';
    }

    // Pick the most informative categorical column (reasonable cardinality 2..20) for secondaryChart
    const bestCat =
      catProfiles.find((c) => c.uniqueCount >= 2 && c.uniqueCount <= 12) ??
      catProfiles.find((c) => c.uniqueCount >= 2 && c.uniqueCount <= 20) ??
      catProfiles[0];
    if (bestCat && bestCat.topValues.length > 0) {
      const catLong = bestCat.topValues.some((d) => d.name.length > 12);
      secondaryChart = {
        title: `Distribution by ${bestCat.name}`,
        subtitle: `${bestCat.uniqueCount} unique values (${rowWord(bestCat.count)})`,
        type: bestCat.uniqueCount <= 5 && !catLong ? 'donut' : catLong ? 'horizontal-bar' : 'bar',
        data: bestCat.topValues,
      };
    }

    kpis = [
      { label: 'Total Rows', value: rows.length.toLocaleString('en-US'), tone: 'accent' },
      { label: 'Columns', value: `${columns.length} (${numericProfiles.length} num · ${catProfiles.length} cat)`, tone: 'neutral' },
      { label: 'Completeness', value: `${completenessPct}%`, tone: Number(completenessPct) >= 95 ? 'positive' : 'neutral' },
    ];
    rankedItems = colDigest;
    customSummary = `Complete profile of ${rowWord(rows.length)} across ${columns.length} columns (${completenessPct}% data completeness, ${missingCells} missing cells). Includes ${numericProfiles.length} numeric metrics and ${catProfiles.length} categorical/date fields.`;
    customInsights = insightList.slice(0, 8);
    extraContext = {
      rowCount: rows.length,
      columnCount: columns.length,
      completenessPct: Number(completenessPct),
      missingCells,
      numericProfiles,
      categoricalProfiles: catProfiles.map((c) => ({
        name: c.name,
        uniqueCount: c.uniqueCount,
        missing: c.missing,
        topValue: c.topValue,
        topCount: c.topCount,
        topValues: c.topValues.slice(0, 5),
      })),
    };
  } else if (operation === 'compare_columns') {
    if (!metricCol || !secondaryCol) {
      return buildUnsupportedResult(
        title,
        'Two numeric columns are required to perform a head-to-head comparison.',
        columnsChecked,
        rows.length,
      );
    }
    const valsA: number[] = [];
    const valsB: number[] = [];
    const paired: Array<{ name: string; value: number; secondary: number }> = [];
    let aHigher = 0;
    let bHigher = 0;
    let ties = 0;
    for (let i = 0; i < rows.length; i += 1) {
      const r = rows[i];
      const av = toFiniteNumber(r[metricCol]);
      const bv = toFiniteNumber(r[secondaryCol]);
      if (av !== null) valsA.push(av);
      if (bv !== null) valsB.push(bv);
      if (av === null || bv === null) {
        skippedRows += 1;
        continue;
      }
      if (av > bv) aHigher += 1;
      else if (bv > av) bHigher += 1;
      else ties += 1;
      const lbl = groupCol && r[groupCol] != null ? String(r[groupCol]) : `Row ${i + 1}`;
      paired.push({ name: lbl, value: roundClean(av, 2), secondary: roundClean(bv, 2) });
    }
    if (paired.length === 0) {
      return buildUnsupportedResult(
        title,
        `No paired numeric observations found for "${metricCol}" vs "${secondaryCol}".`,
        columnsChecked,
        rows.length,
      );
    }
    const sortedA = [...valsA].sort((a, b) => a - b);
    const sortedB = [...valsB].sort((a, b) => a - b);
    const sumA = valsA.reduce((a, b) => a + b, 0);
    const sumB = valsB.reduce((a, b) => a + b, 0);
    const avgA = sumA / valsA.length;
    const avgB = sumB / valsB.length;
    const medA = medianOf(sortedA);
    const medB = medianOf(sortedB);
    const minA = sortedA[0];
    const maxA = sortedA[sortedA.length - 1];
    const minB = sortedB[0];
    const maxB = sortedB[sortedB.length - 1];

    const pAvgA = paired.reduce((a, p) => a + p.value, 0) / paired.length;
    const pAvgB = paired.reduce((a, p) => a + p.secondary, 0) / paired.length;
    const num = paired.reduce((a, p) => a + (p.value - pAvgA) * (p.secondary - pAvgB), 0);
    const denA = paired.reduce((a, p) => a + (p.value - pAvgA) ** 2, 0);
    const denB = paired.reduce((a, p) => a + (p.secondary - pAvgB) ** 2, 0);
    const corr = denA > 0 && denB > 0 ? num / Math.sqrt(denA * denB) : 0;
    const diff = avgA - avgB;
    const diffPct = avgB !== 0 ? (diff / avgB) * 100 : 0;

    chartData = [
      { name: `Avg ${metricCol}`, value: roundClean(avgA, 2) },
      { name: `Avg ${secondaryCol}`, value: roundClean(avgB, 2) },
      { name: `Median ${metricCol}`, value: roundClean(medA, 2) },
      { name: `Median ${secondaryCol}`, value: roundClean(medB, 2) },
      { name: `Max ${metricCol}`, value: roundClean(maxA, 2) },
      { name: `Max ${secondaryCol}`, value: roundClean(maxB, 2) },
      { name: `Min ${metricCol}`, value: roundClean(minA, 2) },
      { name: `Min ${secondaryCol}`, value: roundClean(minB, 2) },
    ];
    chartType = 'horizontal-bar';
    secondaryChart = {
      title: `${metricCol} vs ${secondaryCol} Scatter`,
      subtitle: `${rowWord(paired.length)} · r = ${corr.toFixed(2)}`,
      type: 'scatter',
      xLabel: metricCol,
      yLabel: secondaryCol,
      data: paired.slice(0, 200),
    };
    kpis = [
      { label: `Avg ${metricCol}`, value: formatMetric(avgA, metricCol), tone: 'accent' },
      { label: `Avg ${secondaryCol}`, value: formatMetric(avgB, secondaryCol), tone: 'neutral' },
      {
        label: 'Correlation (r)',
        value: corr.toFixed(2),
        tone: Math.abs(corr) >= 0.5 ? 'positive' : 'neutral',
      },
    ];
    rankedItems = [
      { label: `Average (${metricCol} vs ${secondaryCol})`, formattedValue: `${formatMetric(avgA, metricCol)} vs ${formatMetric(avgB, secondaryCol)}`, share: `${diff >= 0 ? '+' : ''}${formatMetric(diff, metricCol)}` },
      { label: `Median (${metricCol} vs ${secondaryCol})`, formattedValue: `${formatMetric(medA, metricCol)} vs ${formatMetric(medB, secondaryCol)}` },
      { label: `Range ${metricCol}`, formattedValue: `${formatMetric(minA, metricCol)} – ${formatMetric(maxA, metricCol)}`, share: `sum ${formatMetric(sumA, metricCol)}` },
      { label: `Range ${secondaryCol}`, formattedValue: `${formatMetric(minB, secondaryCol)} – ${formatMetric(maxB, secondaryCol)}`, share: `sum ${formatMetric(sumB, secondaryCol)}` },
      { label: `${metricCol} higher`, formattedValue: rowWord(aHigher), share: `${((aHigher / paired.length) * 100).toFixed(1)}%` },
      { label: `${secondaryCol} higher`, formattedValue: rowWord(bHigher), share: `${((bHigher / paired.length) * 100).toFixed(1)}%` },
      { label: 'Equal / tied', formattedValue: rowWord(ties), share: `${((ties / paired.length) * 100).toFixed(1)}%` },
    ];
    customSummary = `Comparing ${metricCol} (avg ${formatMetric(avgA, metricCol)}, range ${formatMetric(minA, metricCol)}–${formatMetric(maxA, metricCol)}) against ${secondaryCol} (avg ${formatMetric(avgB, secondaryCol)}, range ${formatMetric(minB, secondaryCol)}–${formatMetric(maxB, secondaryCol)}) across ${rowWord(paired.length)}. ${metricCol} is higher in ${aHigher} rows (${((aHigher / paired.length) * 100).toFixed(1)}%), ${secondaryCol} in ${bHigher} rows, with correlation r = ${corr.toFixed(2)}.`;
    customInsights = [
      `${metricCol} averages ${formatMetric(avgA, metricCol)} vs ${formatMetric(avgB, secondaryCol)} for ${secondaryCol} (${diff >= 0 ? '+' : ''}${formatMetric(diff, metricCol)}, ${diffPct >= 0 ? '+' : ''}${diffPct.toFixed(1)}%).`,
      `${metricCol} exceeds ${secondaryCol} in ${aHigher} of ${paired.length} rows (${((aHigher / paired.length) * 100).toFixed(1)}%), while ${secondaryCol} is higher in ${bHigher} rows (${((bHigher / paired.length) * 100).toFixed(1)}%) and ${ties} are tied.`,
      `Pearson correlation is r = ${corr.toFixed(2)} (${Math.abs(corr) >= 0.7 ? 'strong' : Math.abs(corr) >= 0.4 ? 'moderate' : 'weak'} ${corr >= 0 ? 'positive' : 'negative'} relationship).`,
      `Totals: ${metricCol} = ${formatMetric(sumA, metricCol)}, ${secondaryCol} = ${formatMetric(sumB, secondaryCol)}.`,
    ];
    extraContext = {
      metricColumn: metricCol,
      secondaryMetricColumn: secondaryCol,
      pairedRows: paired.length,
      avgA: roundClean(avgA, 2),
      avgB: roundClean(avgB, 2),
      medianA: roundClean(medA, 2),
      medianB: roundClean(medB, 2),
      minA: roundClean(minA, 2),
      maxA: roundClean(maxA, 2),
      minB: roundClean(minB, 2),
      maxB: roundClean(maxB, 2),
      sumA: roundClean(sumA, 2),
      sumB: roundClean(sumB, 2),
      meanDiff: roundClean(diff, 2),
      correlation: roundClean(corr, 3),
      aHigherRows: aHigher,
      bHigherRows: bHigher,
      tiedRows: ties,
    };
  } else if (operation === 'histogram') {
    if (!metricCol) {
      return buildUnsupportedResult(
        title,
        'A numeric column is required for a histogram distribution.',
        columnsChecked,
        rows.length,
      );
    }
    const vals: number[] = [];
    for (const r of rows) {
      const n = toFiniteNumber(r[metricCol]);
      if (n === null) skippedRows += 1;
      else vals.push(n);
    }
    if (vals.length === 0) {
      return buildUnsupportedResult(
        title,
        `Column "${metricCol}" contains no numeric values.`,
        columnsChecked,
        rows.length,
      );
    }
    const minV = Math.min(...vals);
    const maxV = Math.max(...vals);
    const binCount = Math.min(8, Math.max(4, Math.round(Math.sqrt(vals.length))));
    const width = maxV === minV ? 1 : (maxV - minV) / binCount;
    const bins = Array.from({ length: binCount }, (_, i) => ({
      name: `${Math.round(minV + i * width)}–${Math.round(minV + (i + 1) * width)}`,
      value: 0,
    }));
    for (const v of vals) {
      const idx = maxV === minV ? 0 : Math.min(binCount - 1, Math.floor((v - minV) / width));
      bins[idx].value += 1;
    }
    chartData = bins;
    chartType = 'histogram';
    xLabel = metricCol;
    yLabel = 'Row Count';
    const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
    kpis = [
      { label: 'Mean', value: formatMetric(avg, metricCol), tone: 'accent' },
      {
        label: 'Range',
        value: `${formatMetric(minV, metricCol)} – ${formatMetric(maxV, metricCol)}`,
        tone: 'neutral',
      },
      { label: 'Valid Observations', value: vals.length.toLocaleString('en-US'), tone: 'positive' },
    ];
    rankedItems = [...bins]
      .sort((a, b) => b.value - a.value)
      .slice(0, 5)
      .map((b) => ({
        label: b.name,
        formattedValue: `${b.value.toLocaleString('en-US')} rows`,
        share: `${Math.round((b.value / vals.length) * 100)}%`,
      }));
  } else if (operation === 'scatter') {
    if (!metricCol || !secondaryCol) {
      return buildUnsupportedResult(
        title,
        'Two numeric columns are required for a scatter correlation plot.',
        columnsChecked,
        rows.length,
      );
    }
    const pts: Array<{ name: string; value: number; secondary: number }> = [];
    for (const r of rows) {
      const xv = toFiniteNumber(r[metricCol]);
      const yv = toFiniteNumber(r[secondaryCol]);
      if (xv === null || yv === null) {
        skippedRows += 1;
        continue;
      }
      const label = groupCol && r[groupCol] != null ? String(r[groupCol]) : `Row ${pts.length + 1}`;
      pts.push({ name: label, value: roundClean(xv, 2), secondary: roundClean(yv, 2) });
    }
    if (pts.length === 0) {
      return buildUnsupportedResult(
        title,
        'No valid numeric pairs found for the scatter plot.',
        columnsChecked,
        rows.length,
      );
    }
    chartData = pts.slice(0, 200);
    chartType = 'scatter';
    xLabel = metricCol;
    yLabel = secondaryCol;
    const avgX = pts.reduce((a, p) => a + p.value, 0) / pts.length;
    const avgY = pts.reduce((a, p) => a + p.secondary, 0) / pts.length;
    const num = pts.reduce((a, p) => a + (p.value - avgX) * (p.secondary - avgY), 0);
    const denX = pts.reduce((a, p) => a + (p.value - avgX) ** 2, 0);
    const denY = pts.reduce((a, p) => a + (p.secondary - avgY) ** 2, 0);
    const corr = denX > 0 && denY > 0 ? num / Math.sqrt(denX * denY) : 0;
    kpis = [
      {
        label: 'Correlation (r)',
        value: corr.toFixed(2),
        tone: Math.abs(corr) >= 0.5 ? 'positive' : 'accent',
      },
      { label: `Avg ${metricCol}`, value: formatMetric(avgX, metricCol), tone: 'neutral' },
      { label: `Avg ${secondaryCol}`, value: formatMetric(avgY, secondaryCol), tone: 'neutral' },
    ];
    rankedItems = pts.slice(0, 5).map((p) => ({
      label: p.name,
      formattedValue: `${formatMetric(p.value, metricCol)} / ${formatMetric(p.secondary, secondaryCol)}`,
    }));
  } else if (operation === 'summary_totals') {
    if (!metricCol) {
      return buildUnsupportedResult(
        title,
        'No numeric column found to summarize.',
        columnsChecked,
        rows.length,
      );
    }
    let totalSum = 0;
    let count = 0;
    let secSum = 0;
    for (const r of rows) {
      const v = toFiniteNumber(r[metricCol]);
      if (v === null) {
        skippedRows += 1;
        continue;
      }
      totalSum += v;
      count += 1;
      if (secondaryCol) {
        const sv = toFiniteNumber(r[secondaryCol]);
        if (sv !== null) secSum += sv;
      }
    }
    rawTotal = totalSum;
    const avg = count > 0 ? totalSum / count : 0;
    chartData = numericCols.slice(0, 6).map((c) => ({
      name: c.name,
      value: Math.round(rows.reduce((acc, r) => acc + (toFiniteNumber(r[c.name]) ?? 0), 0)),
    }));
    chartType = 'bar';
    kpis = [
      { label: `Total ${metricCol}`, value: formatMetric(totalSum, metricCol), tone: 'accent' },
      { label: `Average ${metricCol}`, value: formatMetric(avg, metricCol), tone: 'neutral' },
      secondaryCol
        ? {
            label: `Total ${secondaryCol}`,
            value: formatMetric(secSum, secondaryCol),
            tone: 'positive',
          }
        : { label: 'Rows Evaluated', value: count.toLocaleString('en-US'), tone: 'positive' },
    ];
    rankedItems = chartData.map((d) => ({
      label: d.name,
      formattedValue: formatMetric(d.value, d.name),
    }));
  } else if (operation === 'margin_by_group') {
    if (!groupCol || !metricCol || !secondaryCol) {
      return buildUnsupportedResult(
        title,
        'Margin analysis requires a category column and two numeric columns (e.g., revenue and profit).',
        columnsChecked,
        rows.length,
      );
    }
    const groups = new Map<string, { primary: number; secondary: number }>();
    for (const r of rows) {
      const key = String(r[groupCol] ?? '').trim() || 'Unknown';
      const pVal = toFiniteNumber(r[metricCol]);
      const sVal = toFiniteNumber(r[secondaryCol]);
      if (pVal === null || sVal === null) {
        skippedRows += 1;
        continue;
      }
      const cur = groups.get(key) ?? { primary: 0, secondary: 0 };
      cur.primary += pVal;
      cur.secondary += sVal;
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

    chartData = entries.map((e) => ({
      name: e.name,
      value: roundClean(e.margin, 1),
      secondary: Math.round(e.secondary),
    }));
    chartType = plan.chartType === 'donut' ? 'bar' : String(plan.chartType || 'horizontal-bar');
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
    if (!groupCol) {
      return buildUnsupportedResult(
        title,
        'A grouping column is required for this breakdown.',
        columnsChecked,
        rows.length,
      );
    }
    if (operation !== 'group_count' && !metricCol) {
      return buildUnsupportedResult(
        title,
        'A numeric metric column is required for this aggregation.',
        columnsChecked,
        rows.length,
      );
    }
    const aggGroups = new Map<string, { sum: number; count: number; secSum: number }>();
    let runningRawTotal = 0;
    for (const r of rows) {
      const keyRaw = String(r[groupCol] ?? '').trim() || 'Unspecified';
      const prefix3 = keyRaw.slice(0, 3);
      const key = operation === 'time_trend' && MONTH_ORDER.includes(prefix3) ? prefix3 : keyRaw;
      const cur = aggGroups.get(key) ?? { sum: 0, count: 0, secSum: 0 };
      if (operation === 'group_count') {
        cur.count += 1;
        cur.sum += 1;
        runningRawTotal += 1;
      } else {
        const val = toFiniteNumber(r[metricCol!]);
        if (val === null) {
          skippedRows += 1;
          aggGroups.set(key, cur);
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
      aggGroups.set(key, cur);
    }

    rawTotal = runningRawTotal;
    totalGroups = aggGroups.size;
    const metricLabel = operation === 'group_count' ? 'Records' : metricCol!;
    const useAverage = operation === 'group_avg' || (operation !== 'group_count' && isPercentColumn(metricLabel));
    const aggregated = Array.from(aggGroups.entries()).map(([name, g]) => ({
      name,
      value: useAverage ? (g.count > 0 ? g.sum / g.count : 0) : g.sum,
      count: g.count,
      secSum: g.secSum,
    }));
    fullGroupedSum = aggregated.reduce((acc, g) => acc + g.value, 0);

    const hasLongLabels = aggregated.some((g) => g.name.length > 12);
    const requestedChart = String(plan.chartType || '');

    if (operation === 'time_trend') {
      aggregated.sort((a, b) => {
        const ia = MONTH_ORDER.indexOf(a.name.slice(0, 3));
        const ib = MONTH_ORDER.indexOf(b.name.slice(0, 3));
        const ka = ia === -1 ? 999 : ia;
        const kb = ib === -1 ? 999 : ib;
        return ka !== kb ? ka - kb : a.name.localeCompare(b.name);
      });
      chartType = requestedChart === 'bar' ? 'bar' : 'line';
    } else if (operation === 'bottom_n') {
      aggregated.sort((a, b) => a.value - b.value);
      chartType = requestedChart || 'horizontal-bar';
    } else {
      aggregated.sort((a, b) => b.value - a.value);
      if (requestedChart === 'donut' || requestedChart === 'line') chartType = requestedChart;
      else if (hasLongLabels) chartType = 'horizontal-bar';
      else chartType = requestedChart || 'bar';
    }

    const chartSliceLimit = operation === 'time_trend' ? Math.max(12, Math.min(aggregated.length, 36)) : limit;
    const sliced = aggregated.slice(0, chartSliceLimit);
    chartData = sliced.map((g) => {
      const item: { name: string; value: number; secondary?: number } = {
        name: g.name,
        value: roundClean(g.value, 2),
      };
      if (secondaryCol) item.secondary = roundClean(g.secSum, 2);
      return item;
    });

    const grandTotal = runningRawTotal;
    const validRowCount = Math.max(0, rows.length - skippedRows);
    const hasNegative = aggregated.some((g) => g.value < 0);
    const canComputeShare = !useAverage && !hasNegative && grandTotal > 0;

    // Always choose leader/peak by actual metric value (not chronological index 0 for time_trend!)
    const leader =
      aggregated.length > 0
        ? operation === 'bottom_n'
          ? aggregated.reduce((best, g) => (g.value < best.value ? g : best), aggregated[0])
          : aggregated.reduce((best, g) => (g.value > best.value ? g : best), aggregated[0])
        : undefined;
    const shareOfTotal =
      canComputeShare && leader ? `${((leader.value / grandTotal) * 100).toFixed(1)}%` : null;

    if (canComputeShare && aggregated.length >= 2 && aggregated.length <= 10 && chartType !== 'donut') {
      secondaryChart = {
        title: `Share by ${groupCol}`,
        subtitle: `All ${aggregated.length} groups (${rowWord(validRowCount)})`,
        type: 'donut',
        valuePrefix: prefix,
        valueSuffix: suffix,
        data: chartData,
      };
    }

    kpis = [
      {
        label: useAverage
          ? `Avg ${metricLabel}`
          : operation === 'group_count'
            ? 'Total Records'
            : `Total ${metricLabel}`,
        value: formatMetric(
          useAverage ? (validRowCount > 0 ? grandTotal / validRowCount : 0) : grandTotal,
          metricLabel,
        ),
        tone: 'accent',
      },
      {
        label:
          operation === 'bottom_n'
            ? 'Lowest Group'
            : operation === 'time_trend'
              ? 'Peak Period'
              : 'Leading Group',
        value: leader?.name ?? 'N/A',
        tone: 'neutral',
      },
      {
        label: shareOfTotal ? 'Leader Share' : 'Groups Evaluated',
        value: shareOfTotal ?? String(aggGroups.size),
        tone: 'positive',
      },
    ];
    rankedItems = aggregated.slice(0, 15).map((g) => ({
      label: g.name,
      formattedValue: formatMetric(g.value, metricLabel),
      share: canComputeShare
        ? `${((g.value / grandTotal) * 100).toFixed(1)}%`
        : rowWord(g.count),
    }));
  }

  const verification = verifyAnalysisResult({
    operation,
    rowsEvaluated: rows.length,
    columnsChecked,
    rawTotal,
    fullGroupedSum,
    totalGroups,
    chartData,
    skippedRows,
  });

  const metricNameForLabel =
    operation === 'group_count'
      ? 'Record Count'
      : operation === 'dataset_summary'
        ? 'Dataset Overview'
        : operation === 'compare_columns'
          ? `${metricCol} vs ${secondaryCol}`
          : metricCol || 'Value';

  const defaultSummary =
    customSummary ??
    (chartData.length
      ? `Evaluated ${rowWord(rows.length)} using deterministic ${operation.replace(/_/g, ' ')} on ${columnsChecked.join(', ')}. Top entry is ${rankedItems[0]?.label ?? chartData[0].name} at ${rankedItems[0]?.formattedValue ?? String(chartData[0].value)}.`
      : 'No records matched the requested calculation.');

  const defaultInsights =
    customInsights ?? [
      verification.notes,
      rankedItems[0]
        ? `${rankedItems[0].label} leads at ${rankedItems[0].formattedValue}${rankedItems[0].share ? ` (${rankedItems[0].share}).` : '.'}`
        : `Evaluated ${rowWord(rows.length)}.`,
      rankedItems[1]
        ? `Next ranked group is ${rankedItems[1].label} at ${rankedItems[1].formattedValue}.`
        : `Columns checked: ${columnsChecked.join(', ')}.`,
    ];

  const primaryChart: AnalysisExecution['result']['primaryChart'] = {
    title: title || `${metricNameForLabel} Breakdown`,
    subtitle: `${columnsChecked.slice(0, 3).join(' · ')}${columnsChecked.length > 3 ? ` +${columnsChecked.length - 3}` : ''} (${rowWord(rows.length)})`,
    type: chartType,
    valuePrefix: prefix,
    valueSuffix: suffix,
    data: chartData,
  };
  if (xLabel) primaryChart.xLabel = xLabel;
  if (yLabel) primaryChart.yLabel = yLabel;

  const resultPayload: AnalysisExecution['result'] = {
    title: title || `${metricNameForLabel} Analysis`,
    summary: defaultSummary,
    executionNote: `Deterministic Node.js analytics engine · ${operation} · ${rowWord(rows.length)}`,
    rankedItems,
    kpis,
    insights: defaultInsights,
    primaryChart,
    ...(secondaryChart ? { secondaryChart } : {}),
    chartRationale: buildChartRationale(
      chartType,
      operation,
      chartData.length,
      groupCol,
      metricCol,
      secondaryCol,
      chartData.some((d) => d.value < 0),
    ),
    verification,
  };

  return {
    result: resultPayload,
    verification,
    computedContext: {
      operation,
      columnsChecked,
      rowsEvaluated: rows.length,
      kpis,
      allItems: rankedItems,
      topItems: rankedItems,
      verificationStatus: verification.status,
      reconciled: verification.reconciled,
      ...extraContext,
    },
  };
}
