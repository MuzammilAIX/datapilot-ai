import { describe, expect, it } from 'vitest';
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

describe('dataEngine frontend utilities', () => {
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

  it('detects currency and ID-like columns accurately', () => {
    expect(isCurrencyLikeColumn('Sales')).toBe(true);
    expect(isCurrencyLikeColumn('TotalRevenueUSD')).toBe(true);
    expect(isCurrencyLikeColumn('Profit')).toBe(true);
    expect(isCurrencyLikeColumn('Units')).toBe(false);
    expect(isCurrencyLikeColumn('OrderCount')).toBe(false);

    expect(isIdLikeColumn('match_id')).toBe(true);
    expect(isIdLikeColumn('orderId')).toBe(true);
    expect(isIdLikeColumn('id')).toBe(true);
    expect(isIdLikeColumn('zip_code')).toBe(true);
    expect(isIdLikeColumn('first_ings_score')).toBe(false);
    expect(isIdLikeColumn('paid')).toBe(false);
    expect(isIdLikeColumn('Profit')).toBe(false);
    expect(isIdLikeColumn('bid')).toBe(false);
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

  it('generates dataset-specific suggested prompts for IPL and categorical schemas', () => {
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

  it('builds a deterministic snapshot report and valid vector PDF document', () => {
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
    expect(draft.highlights[0].value).toBe('$80,000');
    expect(draft.highlights[1].value).toBe('Software');
    expect(draft.executiveSummary).toContain('6 indexed rows');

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
