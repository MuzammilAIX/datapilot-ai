export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export interface SupportedModel {
  id: string;
  provider: 'gemini' | 'openai';
  label: string;
  shortLabel: string;
  description: string;
  tier: 'standard' | 'paid';
  pingThinkingLevel?: string;
}

export const SUPPORTED_MODELS: SupportedModel[] = [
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
];

const MODEL_MAP = new Map<string, SupportedModel>(SUPPORTED_MODELS.map((m) => [m.id, m]));

export class AIProviderError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AIProviderError';
    this.status = status;
  }
}

export function resolveModelId(requested?: string | null, fallback?: string | null): string {
  const candidate = (requested ?? '').trim();
  if (candidate && MODEL_MAP.has(candidate)) return candidate;
  const envFallback = (fallback ?? process.env.GEMINI_MODEL ?? DEFAULT_GEMINI_MODEL).trim();
  return MODEL_MAP.has(envFallback) ? envFallback : DEFAULT_GEMINI_MODEL;
}

export function getModelMeta(modelId: string): SupportedModel {
  return MODEL_MAP.get(modelId) ?? MODEL_MAP.get(DEFAULT_GEMINI_MODEL)!;
}

export function getGeminiApiKey(): string | null {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  return key || null;
}

export function getOpenAiApiKey(): string | null {
  const key = (process.env.OPENAI_API_KEY ?? '').trim();
  return key || null;
}

export function safeJsonParse(raw?: string | null): Record<string, unknown> | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const parsed = JSON.parse(trimmed.slice(start, end + 1)) as unknown;
        return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
          ? (parsed as Record<string, unknown>)
          : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function mapOpenAiError(status: number, model: string): AIProviderError {
  if (status === 401 || status === 403) {
    return new AIProviderError(
      status,
      'The OpenAI API key appears invalid or lacks permission. Please verify OPENAI_API_KEY in Settings > Secrets.',
    );
  }
  if (status === 404) {
    return new AIProviderError(
      status,
      `OpenAI model "${model}" is unavailable for this API key. Try selecting GPT-4.1 Mini or GPT-4o Mini.`,
    );
  }
  if (status === 429) {
    return new AIProviderError(
      status,
      'OpenAI rate limit or quota reached. Please check your OpenAI billing balance and try again.',
    );
  }
  return new AIProviderError(status >= 400 && status < 600 ? status : 500, 'OpenAI API request failed.');
}

function mapGeminiError(status: number, rawBody: string): AIProviderError {
  if (status === 403 || rawBody.includes('PERMISSION_DENIED') || rawBody.includes('API_KEY_INVALID')) {
    return new AIProviderError(
      403,
      'The Gemini API key appears invalid or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.',
    );
  }
  if (status === 404 || rawBody.includes('NOT_FOUND')) {
    return new AIProviderError(
      404,
      'The selected Gemini model was not found or is unavailable for this API key. Try selecting Gemini Helium.',
    );
  }
  if (status === 429 || rawBody.includes('RESOURCE_EXHAUSTED')) {
    return new AIProviderError(429, 'Gemini API rate limit reached. Please wait a moment and try again.');
  }
  return new AIProviderError(
    status >= 400 && status < 600 ? status : 500,
    'Unable to complete AI request right now. Please try again.',
  );
}

function extractGeminiText(data: Record<string, unknown>): string {
  if (typeof data.output_text === 'string') return data.output_text;
  if (Array.isArray(data.outputs)) {
    const parts: string[] = [];
    for (const item of data.outputs) {
      if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
        parts.push((item as { text: string }).text);
      }
    }
    if (parts.length > 0) return parts.join('');
  }
  if (Array.isArray(data.candidates) && data.candidates.length > 0) {
    const first = data.candidates[0] as { content?: { parts?: Array<{ text?: unknown }> } };
    const text = first?.content?.parts?.[0]?.text;
    if (typeof text === 'string') return text;
  }
  return '';
}

async function callGeminiInteraction(
  apiKey: string,
  payload: Record<string, unknown>,
  maxRetries = 2,
): Promise<Record<string, unknown>> {
  const url = 'https://generativelanguage.googleapis.com/v1beta/interactions';
  let attempt = 0;
  while (true) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
          'User-Agent': 'aistudio-build',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(30000),
      });
      if (!resp.ok) {
        const rawBody = await resp.text().catch(() => '');
        if (
          attempt < maxRetries &&
          ([429, 502, 503, 504].includes(resp.status) ||
            rawBody.includes('UNAVAILABLE') ||
            rawBody.includes('DEADLINE_EXCEEDED'))
        ) {
          await sleep(400 * 2 ** attempt);
          attempt += 1;
          continue;
        }
        throw mapGeminiError(resp.status, rawBody);
      }
      return (await resp.json()) as Record<string, unknown>;
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      if (attempt < maxRetries) {
        await sleep(400 * 2 ** attempt);
        attempt += 1;
        continue;
      }
      throw new AIProviderError(502, 'Unable to reach Gemini API right now. Please try again.');
    }
  }
}

async function callOpenAiJson(
  apiKey: string,
  model: string,
  systemInstruction: string,
  userPrompt: string,
  maxRetries = 2,
): Promise<string> {
  const url = 'https://api.openai.com/v1/chat/completions';
  let attempt = 0;
  while (true) {
    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: userPrompt },
          ],
        }),
        signal: AbortSignal.timeout(30000),
      });
      if (!resp.ok) {
        if (attempt < maxRetries && [429, 502, 503, 504].includes(resp.status)) {
          await sleep(400 * 2 ** attempt);
          attempt += 1;
          continue;
        }
        throw mapOpenAiError(resp.status, model);
      }
      const data = (await resp.json()) as {
        choices?: Array<{ message?: { content?: unknown } }>;
      };
      const content = data.choices?.[0]?.message?.content;
      return typeof content === 'string' ? content : '';
    } catch (err) {
      if (err instanceof AIProviderError) throw err;
      if (attempt < maxRetries) {
        await sleep(400 * 2 ** attempt);
        attempt += 1;
        continue;
      }
      throw new AIProviderError(502, 'Unable to reach OpenAI API right now. Please try again.');
    }
  }
}

export async function callStructuredAi(params: {
  modelId: string;
  systemInstruction: string;
  promptInput: string;
  schema: Record<string, unknown>;
  schemaHint: string;
}): Promise<string> {
  const meta = getModelMeta(params.modelId);
  if (meta.provider === 'openai') {
    const apiKey = getOpenAiApiKey();
    if (!apiKey) {
      throw new AIProviderError(
        503,
        'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to use OpenAI models.',
      );
    }
    return callOpenAiJson(
      apiKey,
      meta.id,
      `${params.systemInstruction} Respond strictly with a valid JSON object matching this shape: ${params.schemaHint}`,
      params.promptInput,
    );
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new AIProviderError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to use Gemini models.',
    );
  }
  const data = await callGeminiInteraction(apiKey, {
    model: meta.id,
    system_instruction: params.systemInstruction,
    input: params.promptInput,
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: params.schema,
    },
  });
  return extractGeminiText(data);
}

export async function pingAiModel(modelId: string): Promise<Record<string, unknown>> {
  const meta = getModelMeta(modelId);
  const started = Date.now();
  if (meta.provider === 'openai') {
    const apiKey = getOpenAiApiKey();
    if (!apiKey) {
      throw new AIProviderError(
        503,
        'OPENAI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect OpenAI models.',
      );
    }
    const reply = await callOpenAiJson(
      apiKey,
      meta.id,
      'Reply with a JSON object: {"status":"OK"}',
      'Ping',
    );
    return {
      ok: true,
      provider: 'openai',
      model: meta.id,
      label: meta.label,
      tier: meta.tier,
      latencyMs: Date.now() - started,
      reply: (reply || 'OK').trim().slice(0, 60),
    };
  }

  const apiKey = getGeminiApiKey();
  if (!apiKey) {
    throw new AIProviderError(
      503,
      'GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to connect Gemini models.',
    );
  }
  const data = await callGeminiInteraction(apiKey, {
    model: meta.id,
    input: 'Reply with exactly: OK',
    generation_config: {
      thinking_level: meta.pingThinkingLevel ?? 'minimal',
    },
    store: false,
  });
  const reply = extractGeminiText(data).trim().slice(0, 60) || 'OK';
  return {
    ok: true,
    provider: 'gemini',
    model: meta.id,
    label: meta.label,
    tier: meta.tier,
    latencyMs: Date.now() - started,
    reply,
  };
}
