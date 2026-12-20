import { describe, expect, it } from 'vitest';
import { executeAnalysisPlan, type AnalysisPlan } from '../analysisEngine.ts';
import { inferSchema, normalizeUploadedRows } from '../dataEngine.ts';
import type { DataRow } from '../../types.ts';

// Dataset 1: Retail Sales & Operations
const RETAIL_ROWS: DataRow[] = [
  { Month: 'Jan', Region: 'North', Category: 'Electronics', Revenue: 14000, Profit: 4200, Units: 35 },
  { Month: 'Feb', Region: 'South', Category: 'Apparel', Revenue: 8000, Profit: 2400, Units: 80 },
  { Month: 'Mar', Region: 'North', Category: 'Electronics', Revenue: 16000, Profit: 5600, Units: 40 },
  { Month: 'Apr', Region: 'East', Category: 'Home', Revenue: 10000, Profit: 2000, Units: 25 },
  { Month: 'May', Region: 'West', Category: 'Apparel', Revenue: 12000, Profit: 4800, Units: 100 },
  { Month: 'Jun', Region: 'South', Category: 'Home', Revenue: 20000, Profit: 8000, Units: 50 },
];

// Dataset 2: Pakistan Stock Market
const PSX_ROWS: DataRow[] = [
  { Company: 'Fauji Fertilizer', Sector: 'Fertilizer', Close: 142, Volume: 1200000, Change_Pct: 6.2 },
  { Company: 'Fauji Fertilizer', Sector: 'Fertilizer', Close: 148, Volume: 1500000, Change_Pct: 4.2 },
  { Company: 'Systems Limited', Sector: 'Tech', Close: 410, Volume: 650000, Change_Pct: 5.5 },
  { Company: 'Engro Corporation', Sector: 'Fertilizer', Close: 325, Volume: 900000, Change_Pct: 2.1 },
  { Company: 'Oil & Gas Development Co', Sector: 'Energy', Close: 118, Volume: 2100000, Change_Pct: -3.4 },
  { Company: 'Hub Power', Sector: 'Energy', Close: 96, Volume: 1800000, Change_Pct: -1.6 },
];

// Dataset 3: IPL Cricket Matches (includes ID-like match_id column)
const IPL_ROWS: DataRow[] = [
  { match_id: 101, venue: 'Wankhede', toss_winner: 'Mumbai', toss_decision: 'field', first_ings_score: 185, second_ings_score: 188 },
  { match_id: 102, venue: 'Wankhede', toss_winner: 'Gujarat', toss_decision: 'field', first_ings_score: 175, second_ings_score: 179 },
  { match_id: 103, venue: 'Eden Gardens', toss_winner: 'Kolkata', toss_decision: 'bat', first_ings_score: 200, second_ings_score: 182 },
  { match_id: 104, venue: 'Chepauk', toss_winner: 'Chennai', toss_decision: 'bat', first_ings_score: 160, second_ings_score: 150 },
  { match_id: 105, venue: 'Wankhede', toss_winner: 'Mumbai', toss_decision: 'field', first_ings_score: 195, second_ings_score: 190 },
  { match_id: 106, venue: 'Chepauk', toss_winner: 'Gujarat', toss_decision: 'field', first_ings_score: 170, second_ings_score: 171 },
];

describe('3-Dataset 18-Question Analytical Evaluation Suite', () => {
  const retailSchema = inferSchema(RETAIL_ROWS);
  const psxSchema = inferSchema(PSX_ROWS);
  const iplSchema = inferSchema(IPL_ROWS);

  it('normalizes uploaded BOM, blank, and duplicate headers safely', () => {
    const cleaned = normalizeUploadedRows([
      { '\uFEFFRevenue': 100, ' Revenue ': 200, '': 'A', __EMPTY_1: 'B' },
    ]);
    expect(Object.keys(cleaned[0])).toEqual(['Revenue', 'Revenue (2)', 'Column_3', 'Column_4']);
  });

  it('passes all 18 benchmark questions across 3 datasets with tracked metrics and safe refusals', () => {
    interface BenchmarkCase {
      id: number;
      dataset: string;
      rows: DataRow[];
      columns: ReturnType<typeof inferSchema>['columns'];
      plan: AnalysisPlan;
      expectedStatus: 'Verified' | 'Partial' | 'Unsupported';
      assert: (out: ReturnType<typeof executeAnalysisPlan>) => void;
    }

    const cases: BenchmarkCase[] = [
      // --- Dataset 1: Retail Sales (6 questions) ---
      {
        id: 1,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'group_sum', title: 'Revenue by Category', groupByColumn: 'Category', metricColumn: 'Revenue' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data.find((d) => d.name === 'Electronics')?.value).toBe(30000);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Home')?.value).toBe(30000);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Apparel')?.value).toBe(20000);
          expect(o.verification.reconciled).toBe(true);
        },
      },
      {
        id: 2,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'margin_by_group', title: 'Margin by Category', groupByColumn: 'Category', metricColumn: 'Revenue', secondaryMetricColumn: 'Profit' },
        expectedStatus: 'Verified',
        assert: (o) => {
          // Apparel: (2400 + 4800) / (8000 + 12000) = 7200 / 20000 = 36%
          expect(o.result.primaryChart.data.find((d) => d.name === 'Apparel')?.value).toBeCloseTo(36, 1);
          expect(o.result.chartRationale).toContain('bar chart');
        },
      },
      {
        id: 3,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'time_trend', title: 'Monthly Revenue Trend', groupByColumn: 'Month', metricColumn: 'Revenue' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.type).toBe('line');
          expect(o.result.primaryChart.data.map((d) => d.name)).toEqual(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun']);
          expect(o.result.primaryChart.data[5].value).toBe(20000);
        },
      },
      {
        id: 4,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'top_n', title: 'Top Regions by Profit', groupByColumn: 'Region', metricColumn: 'Profit', limit: 2 },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data).toHaveLength(2);
          // South: 2400 + 8000 = 10400; North: 4200 + 5600 = 9800
          expect(o.result.primaryChart.data[0]).toMatchObject({ name: 'South', value: 10400 });
          expect(o.result.primaryChart.data[1]).toMatchObject({ name: 'North', value: 9800 });
        },
      },
      {
        id: 5,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'histogram', title: 'Units Distribution', metricColumn: 'Units' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.type).toBe('histogram');
          const sumCounts = o.result.primaryChart.data.reduce((s, d) => s + d.value, 0);
          expect(sumCounts).toBe(6);
        },
      },
      {
        id: 6,
        dataset: 'Retail Sales',
        rows: RETAIL_ROWS,
        columns: retailSchema.columns,
        plan: { supported: true, operation: 'scatter', title: 'Revenue vs Profit', groupByColumn: 'Category', metricColumn: 'Revenue', secondaryMetricColumn: 'Profit' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.type).toBe('scatter');
          expect(o.result.primaryChart.data).toHaveLength(6);
          expect(o.result.kpis.some((k) => k.label === 'Correlation (r)')).toBe(true);
        },
      },

      // --- Dataset 2: Pakistan Stock Market (6 questions) ---
      {
        id: 7,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'top_n', title: 'Top Performers by Change_Pct', groupByColumn: 'Company', metricColumn: 'Change_Pct', limit: 5 },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.type).toBe('horizontal-bar');
          // Systems Limited: 5.5%, Fauji Fertilizer avg: (6.2 + 4.2)/2 = 5.2%
          expect(o.result.primaryChart.data[0]).toMatchObject({ name: 'Systems Limited', value: 5.5 });
          expect(o.result.primaryChart.data[1]).toMatchObject({ name: 'Fauji Fertilizer', value: 5.2 });
        },
      },
      {
        id: 8,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'bottom_n', title: 'Weakest Stock Performers', groupByColumn: 'Company', metricColumn: 'Change_Pct', limit: 2 },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data[0]).toMatchObject({ name: 'Oil & Gas Development Co', value: -3.4 });
          expect(o.result.primaryChart.data[1]).toMatchObject({ name: 'Hub Power', value: -1.6 });
        },
      },
      {
        id: 9,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'group_sum', title: 'Trading Volume by Sector', groupByColumn: 'Sector', metricColumn: 'Volume' },
        expectedStatus: 'Verified',
        assert: (o) => {
          // Energy: 2.1M + 1.8M = 3.9M; Fertilizer: 1.2M + 1.5M + 0.9M = 3.6M
          expect(o.result.primaryChart.data[0]).toMatchObject({ name: 'Energy', value: 3900000 });
          expect(o.result.primaryChart.data[1]).toMatchObject({ name: 'Fertilizer', value: 3600000 });
        },
      },
      {
        id: 10,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'group_count', title: 'Listings by Sector', groupByColumn: 'Sector' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data.find((d) => d.name === 'Fertilizer')?.value).toBe(3);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Energy')?.value).toBe(2);
          expect(o.verification.columnsChecked).toEqual(['Sector']);
        },
      },
      {
        id: 11,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'group_avg', title: 'Average Close Price by Sector', groupByColumn: 'Sector', metricColumn: 'Close' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data.find((d) => d.name === 'Tech')?.value).toBe(410);
          // Energy: (118 + 96) / 2 = 107
          expect(o.result.primaryChart.data.find((d) => d.name === 'Energy')?.value).toBe(107);
        },
      },
      {
        id: 12,
        dataset: 'Pakistan Stock Market',
        rows: PSX_ROWS,
        columns: psxSchema.columns,
        plan: { supported: true, operation: 'scatter', title: 'Close Price vs Volume', groupByColumn: 'Company', metricColumn: 'Close', secondaryMetricColumn: 'Volume' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.type).toBe('scatter');
          expect(o.result.primaryChart.data).toHaveLength(6);
        },
      },

      // --- Dataset 3: IPL Cricket Matches (6 questions incl. safety & refusal checks) ---
      {
        id: 13,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: { supported: true, operation: 'group_count', title: 'Matches by Venue', groupByColumn: 'venue' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data.find((d) => d.name === 'Wankhede')?.value).toBe(3);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Chepauk')?.value).toBe(2);
          expect(o.verification.columnsChecked).not.toContain('match_id');
        },
      },
      {
        id: 14,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: { supported: true, operation: 'group_avg', title: 'Average First Innings Score by Venue', groupByColumn: 'venue', metricColumn: 'first_ings_score' },
        expectedStatus: 'Verified',
        assert: (o) => {
          // Eden Gardens: 200; Wankhede: (185+175+195)/3 = 185; Chepauk: (160+170)/2 = 165
          expect(o.result.primaryChart.data.find((d) => d.name === 'Eden Gardens')?.value).toBe(200);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Wankhede')?.value).toBe(185);
          expect(o.result.primaryChart.data.find((d) => d.name === 'Chepauk')?.value).toBe(165);
        },
      },
      {
        id: 15,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: { supported: true, operation: 'group_count', title: 'Toss Wins by Team', groupByColumn: 'toss_winner' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data[0]).toMatchObject({ name: 'Mumbai', value: 2 });
          expect(o.result.primaryChart.data.find((d) => d.name === 'Gujarat')?.value).toBe(2);
        },
      },
      {
        id: 16,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: { supported: true, operation: 'group_count', title: 'Toss Decision Split', groupByColumn: 'toss_decision' },
        expectedStatus: 'Verified',
        assert: (o) => {
          expect(o.result.primaryChart.data.find((d) => d.name === 'field')?.value).toBe(4);
          expect(o.result.primaryChart.data.find((d) => d.name === 'bat')?.value).toBe(2);
        },
      },
      {
        id: 17,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: { supported: true, operation: 'top_n', title: 'Top Run Scorers', groupByColumn: 'player_of_match_runs', metricColumn: 'first_ings_score' },
        expectedStatus: 'Unsupported',
        assert: (o) => {
          expect(o.verification.reconciled).toBe(false);
          expect(o.result.primaryChart.data).toHaveLength(0);
          expect(o.verification.notes).toContain('player_of_match_runs');
        },
      },
      {
        id: 18,
        dataset: 'IPL Matches',
        rows: IPL_ROWS,
        columns: iplSchema.columns,
        plan: {
          supported: true,
          operation: 'exec_arbitrary_python' as unknown as AnalysisPlan['operation'],
          title: 'Arbitrary Code Attempt',
          groupByColumn: 'venue',
          metricColumn: 'first_ings_score',
        },
        expectedStatus: 'Unsupported',
        assert: (o) => {
          expect(o.verification.status).toBe('Unsupported');
          expect(o.result.primaryChart.data).toHaveLength(0);
        },
      },
    ];

    let passedQuestions = 0;
    const latenciesMs: number[] = [];

    for (const tc of cases) {
      const t0 = performance.now();
      const out = executeAnalysisPlan(tc.rows, tc.columns, tc.plan);
      const dt = performance.now() - t0;
      latenciesMs.push(dt);

      expect(out.verification.status).toBe(tc.expectedStatus);
      tc.assert(out);
      passedQuestions += 1;
    }

    const avgLatencyMs = latenciesMs.reduce((a, b) => a + b, 0) / latenciesMs.length;
    expect(passedQuestions).toBe(18);
    expect(avgLatencyMs).toBeLessThan(50);
  });
});
