import { describe, expect, it } from 'vitest';
import {
  executeAnalysisPlan,
  verifyAnalysisResult,
  type AnalysisPlan,
} from '../analysisEngine.ts';
import {
  buildComputedSnapshotReport,
  buildHistogramData,
  buildReportMarkdown,
  buildScatterData,
  buildSuggestedPrompts,
  computeDatasetAnalytics,
  inferSchema,
  isCurrencyLikeColumn,
  isIdLikeColumn,
  sanitizeFilename,
} from '../dataEngine.ts';
import { buildReportPdfDocument } from '../pdfReportGenerator.ts';
import type { DataRow, DatasetRecord } from '../../types.ts';

const SAMPLE_ROWS: DataRow[] = [
  { Month: 'Jan', Category: 'Software', Product: 'CRM Pro', Revenue: 12000, Profit: 4800, Units: 40 },
  { Month: 'Feb', Category: 'Hardware', Product: 'Server X', Revenue: 18000, Profit: 3600, Units: 12 },
  { Month: 'Mar', Category: 'Software', Product: 'BI Suite', Revenue: 15000, Profit: 6750, Units: 50 },
  { Month: 'Apr', Category: 'Services', Product: 'Onboarding', Revenue: 9000, Profit: 4500, Units: 18 },
  { Month: 'May', Category: 'Hardware', Product: 'Edge Box', Revenue: 6000, Profit: 1200, Units: 10 },
  { Month: 'Jun', Category: 'Software', Product: 'CRM Pro', Revenue: 20000, Profit: 9000, Units: 62 },
];

describe('dataEngine utilities', () => {
  it('sanitizes filenames against traversal and unsafe characters', () => {
    expect(sanitizeFilename('../../etc/passwd')).toBe('passwd');
    expect(sanitizeFilename('Q4:Sales<Report>?.csv')).toBe('Q4_Sales_Report_.csv');
    const longName = `${'a'.repeat(160)}.xlsx`;
    const result = sanitizeFilename(longName);
    expect(result.length).toBeLessThanOrEqual(120);
    expect(result.endsWith('.xlsx')).toBe(true);
  });

  it('infers schema with accurate numeric stats, null percentages, and duplicates', () => {
    const rows: DataRow[] = [
      { Category: 'A', Value: 10 },
      { Category: 'A', Value: 10 },
      { Category: 'B', Value: 30 },
      { Category: 'C', Value: null },
    ];
    const profiled = inferSchema(rows);
    expect(profiled.duplicateRows).toBe(1);
    expect(profiled.missingCells).toBe(1);
    const valCol = profiled.columns.find((c) => c.name === 'Value');
    expect(valCol?.kind).toBe('NUM');
    expect(valCol?.min).toBe(10);
    expect(valCol?.max).toBe(30);
    expect(valCol?.mean).toBeCloseTo(16.67, 1);
    expect(valCol?.median).toBe(10);
    expect(valCol?.nullPct).toBe(25);
  });

  it('builds scatter points and histogram bins', () => {
    const scatter = buildScatterData(SAMPLE_ROWS, 'Revenue', 'Profit', 'Product');
    expect(scatter).toHaveLength(6);
    expect(scatter[0]).toMatchObject({ name: 'CRM Pro', value: 12000, secondary: 4800 });

    const hist = buildHistogramData(SAMPLE_ROWS, 'Revenue', 4);
    expect(hist).toHaveLength(4);
    const totalCount = hist.reduce((sum, b) => sum + b.value, 0);
    expect(totalCount).toBe(6);
  });

  it('exports report as clean Markdown', () => {
    const md = buildReportMarkdown({
      title: 'Q4 Summary',
      datasetName: 'sales.csv',
      generatedLabel: 'Dec 19, 2026',
      executiveSummary: 'Strong growth across Software.',
      highlights: [{ label: 'Revenue', value: '$80k', context: 'Up 14%' }],
      keyFindings: ['Software drove 59% of total revenue.'],
      recommendations: ['Expand CRM Pro enterprise tier.'],
      methodology: 'Deterministic aggregation.',
    });
    expect(md).toContain('# Q4 Summary');
    expect(md).toContain('**Dataset:** sales.csv');
    expect(md).toContain('- **Revenue:** $80k (Up 14%)');
    expect(md).toContain('1. Expand CRM Pro enterprise tier.');
  });

  it('detects currency columns accurately without prefixing generic numeric columns', () => {
    expect(isCurrencyLikeColumn('Sales')).toBe(true);
    expect(isCurrencyLikeColumn('TotalRevenueUSD')).toBe(true);
    expect(isCurrencyLikeColumn('Profit')).toBe(true);
    expect(isCurrencyLikeColumn('Units')).toBe(false);
    expect(isCurrencyLikeColumn('OrderCount')).toBe(false);
  });

  it('reports honest dateFilterMatched state and supports metric overrides', () => {
    const schema = inferSchema(SAMPLE_ROWS);
    const dataset: DatasetRecord = {
      id: 'test-sales',
      name: 'test-sales.csv',
      format: 'CSV',
      uploadedAt: 'Dec 19, 2026',
      fileSizeBytes: 1200,
      fileSizeLabel: '1.2 KB',
      displayRowCount: SAMPLE_ROWS.length,
      rows: SAMPLE_ROWS,
      columns: schema.columns,
      duplicateRows: schema.duplicateRows,
      missingCells: schema.missingCells,
    };

    const q4 = computeDatasetAnalytics(dataset, 'Q4 2026');
    expect(q4.dateFilterMatched).toBe(false);
    expect(q4.filteredRowCount).toBe(6);

    const unitsView = computeDatasetAnalytics(dataset, 'Last 12 Months', 'Units');
    expect(unitsView.salesCol).toBe('Units');
    expect(unitsView.isSalesCurrency).toBe(false);
    expect(unitsView.totalSales).toBe(192);
  });

  it('builds a deterministic snapshot report strictly from real dataset values', () => {
    const schema = inferSchema(SAMPLE_ROWS);
    const dataset: DatasetRecord = {
      id: 'test-snap',
      name: 'test-snap.csv',
      format: 'CSV',
      uploadedAt: 'Dec 19, 2026',
      fileSizeBytes: 1200,
      fileSizeLabel: '1.2 KB',
      displayRowCount: SAMPLE_ROWS.length,
      rows: SAMPLE_ROWS,
      columns: schema.columns,
      duplicateRows: schema.duplicateRows,
      missingCells: schema.missingCells,
    };

    const snap = buildComputedSnapshotReport(dataset, { title: 'Test Snapshot' });
    expect(snap.title).toBe('Test Snapshot');
    expect(snap.highlights[0].value).toBe('$80,000');
    expect(snap.highlights[1].value).toBe('Software');
    expect(snap.executiveSummary).toContain('6 indexed rows');
    expect(snap.methodology).toContain('No generative AI text was fabricated');
  });
});

describe('analysisEngine deterministic execution', () => {
  const { columns } = inferSchema(SAMPLE_ROWS);

  it('executes group_sum and reconciles total revenue', () => {
    const plan: AnalysisPlan = {
      supported: true,
      operation: 'group_sum',
      title: 'Revenue by Category',
      groupByColumn: 'Category',
      metricColumn: 'Revenue',
      chartType: 'bar',
    };
    const out = executeAnalysisPlan(SAMPLE_ROWS, columns, plan);
    expect(out.verification.status).toBe('Verified');
    expect(out.verification.reconciled).toBe(true);
    expect(out.result.primaryChart.data[0]).toMatchObject({ name: 'Software', value: 47000 });
    expect(out.result.primaryChart.data.reduce((s, d) => s + d.value, 0)).toBe(80000);
  });

  it('executes group_avg, group_count, top_n, and bottom_n accurately', () => {
    const avgOut = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'group_avg',
      title: 'Average Revenue',
      groupByColumn: 'Category',
      metricColumn: 'Revenue',
    });
    expect(avgOut.result.primaryChart.data[0].name).toBe('Software');
    expect(avgOut.result.primaryChart.data[0].value).toBeCloseTo(15666.67, 1);

    const countOut = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'group_count',
      title: 'Records by Category',
      groupByColumn: 'Category',
    });
    expect(countOut.result.primaryChart.data.find((d) => d.name === 'Software')?.value).toBe(3);

    const topOut = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'top_n',
      title: 'Top Products',
      groupByColumn: 'Product',
      metricColumn: 'Revenue',
      limit: 2,
    });
    expect(topOut.result.primaryChart.data).toHaveLength(2);
    expect(topOut.result.primaryChart.data[0].name).toBe('CRM Pro');

    const botOut = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'bottom_n',
      title: 'Lowest Products',
      groupByColumn: 'Product',
      metricColumn: 'Revenue',
      limit: 2,
    });
    expect(botOut.result.primaryChart.data[0].name).toBe('Edge Box');
  });

  it('executes time_trend in calendar month order', () => {
    const out = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'time_trend',
      title: 'Monthly Revenue Trend',
      groupByColumn: 'Month',
      metricColumn: 'Revenue',
    });
    expect(out.verification.status).toBe('Verified');
    expect(out.result.primaryChart.type).toBe('line');
    expect(out.result.primaryChart.data.map((d) => d.name)).toEqual([
      'Jan',
      'Feb',
      'Mar',
      'Apr',
      'May',
      'Jun',
    ]);
  });

  it('executes margin_by_group accurately', () => {
    const out = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'margin_by_group',
      title: 'Profit Margin by Category',
      groupByColumn: 'Category',
      metricColumn: 'Revenue',
      secondaryMetricColumn: 'Profit',
    });
    expect(out.verification.status).toBe('Verified');
    expect(out.result.primaryChart.valueSuffix).toBe('%');
    // Services: 4500/9000 = 50%
    expect(out.result.primaryChart.data[0]).toMatchObject({ name: 'Services', value: 50 });
  });

  it('executes summary_totals, histogram, and scatter', () => {
    const totals = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'summary_totals',
      title: 'Headline Totals',
      metricColumn: 'Revenue',
      secondaryMetricColumn: 'Profit',
    });
    expect(totals.verification.status).toBe('Verified');
    expect(totals.result.kpis[0].value).toBe('$80,000');

    const hist = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'histogram',
      title: 'Revenue Distribution',
      metricColumn: 'Revenue',
    });
    expect(hist.result.primaryChart.type).toBe('histogram');
    expect(hist.verification.status).toBe('Verified');

    const scatter = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'scatter',
      title: 'Revenue vs Profit',
      metricColumn: 'Revenue',
      secondaryMetricColumn: 'Profit',
      groupByColumn: 'Product',
    });
    expect(scatter.result.primaryChart.type).toBe('scatter');
    expect(scatter.verification.status).toBe('Verified');
    expect(scatter.result.primaryChart.data).toHaveLength(6);
  });

  it('rejects hallucinated/missing columns cleanly without fabricating results', () => {
    const out = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: true,
      operation: 'group_sum',
      title: 'Invalid Query',
      groupByColumn: 'NonExistentRegion',
      metricColumn: 'Revenue',
    });
    expect(out.verification.status).toBe('Unsupported');
    expect(out.verification.reconciled).toBe(false);
    expect(out.result.primaryChart.data).toHaveLength(0);
  });

  it('flags partial reconciliation mismatch in verifyAnalysisResult', () => {
    const v = verifyAnalysisResult({
      operation: 'group_sum',
      rowsEvaluated: 5,
      columnsChecked: ['Category', 'Revenue'],
      rawTotal: 1000,
      chartData: [{ name: 'A', value: 400 }],
      skippedRows: 1,
      hasMissingColumns: false,
    });
    expect(v.status).toBe('Partial');
    expect(v.reconciled).toBe(false);
  });

  it('returns Unsupported without fake metrics when dataset has no rows', () => {
    const out = executeAnalysisPlan([], columns, {
      supported: true,
      operation: 'group_sum',
      title: 'Revenue by Category',
      groupByColumn: 'Category',
      metricColumn: 'Revenue',
    });
    expect(out.verification.status).toBe('Unsupported');
    expect(out.verification.rowsEvaluated).toBe(0);
    expect(out.result.primaryChart.data).toHaveLength(0);
    expect(out.result.rankedItems).toHaveLength(0);
  });

  it('marks result Partial when numeric metric contains missing/null rows', () => {
    const rowsWithNull: DataRow[] = [
      { Category: 'Software', Revenue: 1000 },
      { Category: 'Software', Revenue: null },
      { Category: 'Hardware', Revenue: 500 },
    ];
    const profiled = inferSchema(rowsWithNull);
    const out = executeAnalysisPlan(rowsWithNull, profiled.columns, {
      supported: true,
      operation: 'group_sum',
      title: 'Revenue by Category',
      groupByColumn: 'Category',
      metricColumn: 'Revenue',
    });
    expect(out.verification.status).toBe('Partial');
    expect(out.verification.rowsEvaluated).toBe(3);
    expect(out.result.primaryChart.data.reduce((s, d) => s + d.value, 0)).toBe(1500);
  });

  it('respects explicit unsupported plans from the query planner', () => {
    const out = executeAnalysisPlan(SAMPLE_ROWS, columns, {
      supported: false,
      operation: 'summary_totals',
      title: 'External Weather Forecast',
      unsupportedReason: 'Weather data is not present in this sales dataset.',
    });
    expect(out.verification.status).toBe('Unsupported');
    expect(out.verification.reconciled).toBe(false);
    expect(out.result.summary).toContain('Weather data is not present');
    expect(out.result.primaryChart.data).toHaveLength(0);
    expect(out.verification.notes).toContain('Weather data is not present');
    expect(out.verification.columnsChecked).toEqual([]);
  });

  it('detects ID-like columns without misclassifying metrics', () => {
    expect(isIdLikeColumn('match_id')).toBe(true);
    expect(isIdLikeColumn('orderId')).toBe(true);
    expect(isIdLikeColumn('id')).toBe(true);
    expect(isIdLikeColumn('zip_code')).toBe(true);
    expect(isIdLikeColumn('first_ings_score')).toBe(false);
    expect(isIdLikeColumn('paid')).toBe(false);
    expect(isIdLikeColumn('Profit')).toBe(false);
    expect(isIdLikeColumn('bid')).toBe(false);
  });

  it('generates dataset-specific suggested prompts for IPL and sales schemas', () => {
    const iplPrompts = buildSuggestedPrompts([
      { name: 'match_id', dtype: 'int64', kind: 'NUM', missing: 0, uniqueCount: 74 },
      { name: 'date', dtype: 'string', kind: 'TEXT', missing: 0, uniqueCount: 55 },
      { name: 'venue', dtype: 'categorical', kind: 'CAT', missing: 0, uniqueCount: 6 },
      { name: 'toss_winner', dtype: 'categorical', kind: 'CAT', missing: 0, uniqueCount: 10 },
      { name: 'first_ings_score', dtype: 'float64', kind: 'NUM', missing: 0, uniqueCount: 45 },
      { name: 'second_ings_score', dtype: 'float64', kind: 'NUM', missing: 0, uniqueCount: 42 },
    ]);
    expect(iplPrompts.length).toBeGreaterThanOrEqual(3);
    expect(iplPrompts.length).toBeLessThanOrEqual(5);
    const joined = iplPrompts.join(' | ').toLowerCase();
    expect(joined).not.toContain('sales');
    expect(joined).not.toContain('profit');
    expect(joined).not.toContain('product');
    expect(joined).not.toContain('match_id');
    expect(joined).toContain('first_ings_score');
    expect(joined).toContain('venue');

    const catOnlyPrompts = buildSuggestedPrompts([
      { name: 'team', dtype: 'categorical', kind: 'CAT', missing: 0, uniqueCount: 8 },
      { name: 'city', dtype: 'categorical', kind: 'CAT', missing: 0, uniqueCount: 6 },
    ]);
    expect(catOnlyPrompts.some((p) => p.includes('team'))).toBe(true);
    expect(catOnlyPrompts[catOnlyPrompts.length - 1]).toBe('Generate summary report');
  });

  it('averages percentage-change columns and omits bogus shares when negative values exist', () => {
    const stockRows: DataRow[] = [
      { Company: 'Fauji Fertilizer', Change_Pct: 5.0 },
      { Company: 'Fauji Fertilizer', Change_Pct: 2.5 },
      { Company: 'Engro Corporation', Change_Pct: 3.0 },
      { Company: 'Oil & Gas Development Co', Change_Pct: -4.0 },
    ];
    const stockCols = inferSchema(stockRows).columns;
    const out = executeAnalysisPlan(stockRows, stockCols, {
      supported: true,
      operation: 'top_n',
      title: 'Top Performing Companies',
      groupByColumn: 'Company',
      metricColumn: 'Change_Pct',
      limit: 5,
    });
    expect(out.result.primaryChart.type).toBe('horizontal-bar');
    expect(out.result.primaryChart.data[0]).toMatchObject({ name: 'Fauji Fertilizer', value: 3.75 });
    expect(out.result.kpis[0].label).toBe('Avg Change_Pct');
    expect(out.result.rankedItems[0].share).toBe('2 rows');
    expect(out.result.kpis.some((k) => k.label === 'Leader Share')).toBe(false);
  });

  it('builds a valid PDF report containing dataset charts and AI analysis insights', () => {
    const schema = inferSchema(SAMPLE_ROWS);
    const dataset: DatasetRecord = {
      id: 'ds-pdf',
      name: 'sales.csv',
      format: 'CSV',
      uploadedAt: 'Dec 19, 2026',
      fileSizeBytes: 512,
      fileSizeLabel: '1 KB',
      displayRowCount: SAMPLE_ROWS.length,
      rows: SAMPLE_ROWS,
      columns: schema.columns,
      duplicateRows: 0,
      missingCells: 0,
    };
    const draft = buildComputedSnapshotReport(dataset, { title: 'Q2 Sales PDF' });
    const doc = buildReportPdfDocument({
      report: {
        id: 'rep-pdf',
        datasetName: dataset.name,
        status: 'Ready',
        generatedLabel: 'Dec 19, 2026',
        generatedIso: '2026-12-19',
        fileSizeLabel: '10 KB',
        accent: 'primary',
        source: 'computed',
        ...draft,
      },
      dataset,
    });
    const bytes = new Uint8Array(doc.output('arraybuffer'));
    const header = String.fromCharCode(...bytes.slice(0, 5));
    expect(header).toBe('%PDF-');
    expect(bytes.byteLength).toBeGreaterThan(1500);
  });
});

