export type NavRoute =
  | 'overview'
  | 'data-workspace'
  | 'ai-analyst'
  | 'visualizations'
  | 'reports'
  | 'analysis-history'
  | 'settings'
  | 'signin'
  | 'signup'
  | 'forgot-password';

export type ColumnKind = 'TEXT' | 'NUM' | 'CAT' | 'DATE';

export interface ColumnInfo {
  name: string;
  dtype: string;
  kind: ColumnKind;
  missing: number;
  nullPct?: number;
  uniqueCount: number;
  min?: number;
  max?: number;
  mean?: number;
  median?: number;
}

export type DataRow = Record<string, string | number | null | undefined>;

export interface DatasetRecord {
  id: string;
  name: string;
  format: string;
  uploadedAt: string;
  fileSizeBytes: number;
  fileSizeLabel: string;
  displayRowCount: number;
  rows: DataRow[];
  columns: ColumnInfo[];
  duplicateRows: number;
  missingCells: number;
  isSample?: boolean;
}

export type ChartKind = 'bar' | 'horizontal-bar' | 'line' | 'donut' | 'scatter' | 'histogram';

export interface ChartDatum {
  name: string;
  value: number;
  secondary?: number;
}

export interface ChartSpec {
  id?: string;
  title: string;
  subtitle: string;
  type: ChartKind;
  valuePrefix?: string;
  valueSuffix?: string;
  xLabel?: string;
  yLabel?: string;
  data: ChartDatum[];
}

export interface RankedItem {
  label: string;
  formattedValue: string;
  share?: string;
}

export interface MetricCallout {
  label: string;
  value: string;
  tone: 'neutral' | 'accent' | 'positive';
}

export interface AgentStepTrace {
  step: 'Data Profiler' | 'Planner' | 'Analysis Tool' | 'Chart Tool' | 'Verifier' | 'Narrator';
  status: 'completed' | 'warning' | 'blocked';
  durationMs?: number;
  summary: string;
  output?: string;
}

export interface VerificationMetadata {
  status: 'Verified' | 'Partial' | 'Unsupported';
  operation: string;
  rowsEvaluated: number;
  columnsChecked: string[];
  reconciled: boolean;
  notes?: string;
  responseTimeMs?: number;
  executionTrace?: AgentStepTrace[];
}

export interface AnalystResponseData {
  title: string;
  summary: string;
  executionNote: string;
  rankedItems: RankedItem[];
  kpis: MetricCallout[];
  insights: string[];
  primaryChart: ChartSpec;
  chartRationale?: string;
  secondaryChart?: ChartSpec;
  verification?: VerificationMetadata;
}

export interface ConversationMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  datasetName: string;
  verifiedRowCount?: number;
  structured?: AnalystResponseData;
  isError?: boolean;
  isSamplePreview?: boolean;
  retryQuestion?: string;
}

export interface AnalysisHistoryItem {
  id: string;
  question: string;
  datasetName: string;
  dateLabel: string;
  dateIso: string;
  status: 'Completed' | 'Cached';
  category: 'bar' | 'trend' | 'users' | 'margin';
  summary: string;
  messages: ConversationMessage[];
  verification?: VerificationMetadata;
}

export interface ReportHighlight {
  label: string;
  value: string;
  context?: string;
}

export interface ReportRecord {
  id: string;
  title: string;
  datasetName: string;
  status: 'Ready' | 'Archived';
  description: string;
  generatedLabel: string;
  generatedIso: string;
  fileSizeLabel: string;
  accent: 'primary' | 'secondary';
  executiveSummary: string;
  highlights: ReportHighlight[];
  keyFindings: string[];
  recommendations: string[];
  methodology: string;
  source?: 'gemini' | 'computed' | 'sample';
  isSamplePreview?: boolean;
}

export interface BackendHealth {
  status: 'operational' | 'degraded' | 'offline';
  httpStatus: number;
  geminiConfigured: boolean;
  openaiConfigured?: boolean;
  model: string;
  models?: Array<{
    id: string;
    provider?: 'gemini' | 'openai';
    label: string;
    shortLabel: string;
    description: string;
    tier: 'standard' | 'paid';
    pingThinkingLevel?: 'minimal' | 'low';
  }>;
  runtime: string;
  version: string;
  lastChecked: string;
  apiBaseUrl: string;
}

export interface WorkspaceNotification {
  id: string;
  title: string;
  detail: string;
  time: string;
  read: boolean;
}

export interface WorkspaceSettings {
  theme: 'dark' | 'light';
  completionAlerts: boolean;
  selectedModel?: string;
}

export interface AuthUser {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
  phone?: string;
  photoURL?: string;
}
