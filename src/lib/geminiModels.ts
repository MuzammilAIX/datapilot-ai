export type AIProvider = 'gemini' | 'openai';
export type GeminiModelTier = 'standard' | 'paid';

export interface GeminiModelOption {
  id: string;
  provider: AIProvider;
  label: string;
  shortLabel: string;
  description: string;
  tier: GeminiModelTier;
  pingThinkingLevel?: 'minimal' | 'low';
}

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const GEMINI_MODELS: readonly GeminiModelOption[] = [
  {
    id: 'gemini-helium',
    provider: 'gemini',
    label: 'Gemini Helium',
    shortLabel: 'Helium',
    description: 'Fast, balanced default for conversational BI analysis and report writing.',
    tier: 'standard',
    pingThinkingLevel: 'minimal',
  },
  {
    id: 'gemini-3.5-flash-lite',
    provider: 'gemini',
    label: 'Gemini 3.5 Flash Lite',
    shortLabel: 'Flash Lite',
    description: 'Lowest-latency model for quick schema queries and rapid exploration.',
    tier: 'standard',
    pingThinkingLevel: 'minimal',
  },
  {
    id: 'gemini-4-hydrogen',
    provider: 'gemini',
    label: 'Gemini 4 Hydrogen',
    shortLabel: 'Hydrogen',
    description: 'Enhanced multi-step reasoning for complex aggregations and trend narratives.',
    tier: 'standard',
    pingThinkingLevel: 'low',
  },
  {
    id: 'gpt-4.1-mini',
    provider: 'openai',
    label: 'OpenAI GPT-4.1 Mini',
    shortLabel: 'GPT-4.1 Mini',
    description: 'Fast, cost-effective OpenAI model for structured BI planning and reporting.',
    tier: 'paid',
  },
  {
    id: 'gpt-4.1',
    provider: 'openai',
    label: 'OpenAI GPT-4.1',
    shortLabel: 'GPT-4.1',
    description: 'Strong reasoning for complex business metrics and executive synthesis.',
    tier: 'paid',
  },
  {
    id: 'gpt-4o-mini',
    provider: 'openai',
    label: 'OpenAI GPT-4o Mini',
    shortLabel: 'GPT-4o Mini',
    description: 'Lightweight OpenAI model for quick data questions and summaries.',
    tier: 'paid',
  },
] as const;

const MODEL_MAP = new Map<string, GeminiModelOption>(GEMINI_MODELS.map((m) => [m.id, m]));

export function isSupportedGeminiModel(id: unknown): id is string {
  return typeof id === 'string' && MODEL_MAP.has(id.trim());
}

export function getGeminiModelOption(id: string | undefined): GeminiModelOption {
  if (id && MODEL_MAP.has(id.trim())) {
    return MODEL_MAP.get(id.trim())!;
  }
  return GEMINI_MODELS[0];
}

export function resolveGeminiModel(requested: unknown, fallback: string = DEFAULT_GEMINI_MODEL): string {
  if (isSupportedGeminiModel(requested)) {
    return requested.trim();
  }
  if (isSupportedGeminiModel(fallback)) {
    return fallback.trim();
  }
  return DEFAULT_GEMINI_MODEL;
}
