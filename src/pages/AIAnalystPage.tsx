import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Bot,
  CheckCircle2,
  Copy,
  FileSpreadsheet,
  History,
  Loader2,
  Paperclip,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { DynamicChart } from '../components/DynamicChart';
import { Badge, Button, Input } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';
import {
  buildSuggestedPrompts,
  computeDatasetAnalytics,
  formatTimestamp,
  isIdLikeColumn,
  parseUploadedFile,
} from '../lib/dataEngine';
import { GEMINI_MODELS, getGeminiModelOption, resolveGeminiModel } from '../lib/geminiModels';
import type { AnalysisHistoryItem, AnalystResponseData, ColumnInfo, ConversationMessage } from '../types';

const ANALYSIS_STAGES = [
  'Planning query against dataset schema…',
  'Executing deterministic calculations…',
  'Verifying row totals and reconciliation…',
  'Formatting grounded executive summary…',
];

function buildColumnPrompt(col: ColumnInfo, allColumns: ColumnInfo[]): string {
  const numericCol = allColumns.find((c) => c.kind === 'NUM' && !isIdLikeColumn(c.name));
  const categoryCol = allColumns.find((c) => (c.kind === 'CAT' || c.kind === 'TEXT') && !isIdLikeColumn(c.name));
  const dateCol = allColumns.find((c) => c.kind === 'DATE');

  if (isIdLikeColumn(col.name) && categoryCol) {
    return `Count records by ${categoryCol.name}`;
  }
  if (col.kind === 'DATE' && numericCol) {
    return `Show ${numericCol.name} trend by ${col.name}`;
  }
  if (col.kind === 'NUM' && categoryCol) {
    return `Average ${col.name} by ${categoryCol.name}`;
  }
  if (col.kind === 'NUM') {
    return `Show distribution of ${col.name}`;
  }
  if ((col.kind === 'CAT' || col.kind === 'TEXT') && numericCol) {
    return `Count records by ${col.name}`;
  }
  if (dateCol && numericCol) {
    return `Show ${numericCol.name} trend over ${dateCol.name}`;
  }
  return `Count records by ${col.name}`;
}

export function AIAnalystPage() {
  const {
    user,
    datasets,
    activeDataset,
    setActiveDatasetId,
    addUploadedDataset,
    conversation,
    setConversation,
    appendMessages,
    startNewConversation,
    restoreSampleConversation,
    history,
    addHistoryItem,
    deleteHistoryItem,
    openHistoryInAnalyst,
    health,
    recheckHealth,
    settings,
    updateSettings,
    setRoute,
    showToast,
  } = useWorkspace();

  const availableModels = health.models?.length ? health.models : GEMINI_MODELS;
  const activeModelId = resolveGeminiModel(settings.selectedModel, health.model);
  const activeModelMeta = getGeminiModelOption(activeModelId);
  const activeProviderReady =
    health.httpStatus > 0 &&
    (activeModelMeta.provider === 'openai'
      ? Boolean(health.openaiConfigured)
      : Boolean(health.geminiConfigured));
  const activeProviderSecret =
    activeModelMeta.provider === 'openai' ? 'OPENAI_API_KEY' : 'GEMINI_API_KEY';
  const activeProviderName = activeModelMeta.provider === 'openai' ? 'OpenAI' : 'Gemini';

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [uploadingFile, setUploadingFile] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [checkingHealth, setCheckingHealth] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const analytics = useMemo(() => computeDatasetAnalytics(activeDataset), [activeDataset]);
  const suggestedPrompts = useMemo(
    () => buildSuggestedPrompts(activeDataset.columns),
    [activeDataset.columns],
  );

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [conversation.length, loading]);

  useEffect(() => {
    if (!loading) {
      setStageIndex(0);
      return;
    }
    const timer = window.setInterval(() => {
      setStageIndex((prev) => (prev < ANALYSIS_STAGES.length - 1 ? prev + 1 : prev));
    }, 1600);
    return () => window.clearInterval(timer);
  }, [loading]);

  useEffect(() => {
    if (!historyOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHistoryOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [historyOpen]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (item) =>
        item.question.toLowerCase().includes(q) ||
        item.datasetName.toLowerCase().includes(q) ||
        item.summary.toLowerCase().includes(q),
    );
  }, [history, historySearch]);

  const handleRecheckHealth = async () => {
    setCheckingHealth(true);
    try {
      const next = await recheckHealth();
      if (next.status === 'operational') {
        showToast('Gemini analysis service is ready.');
      } else if (next.status === 'degraded') {
        showToast('Server is online, but GEMINI_API_KEY is not configured.');
      } else {
        showToast('Unable to reach the analysis server.');
      }
    } finally {
      setCheckingHealth(false);
    }
  };

  const handleCopy = async (msg: ConversationMessage) => {
    const lines: string[] = [];
    if (msg.isSamplePreview) {
      lines.push('[Sample Preview — Not a Live Calculated Result]');
    }
    if (msg.structured) {
      lines.push(msg.structured.title);
      lines.push(msg.structured.summary);
      if (msg.structured.rankedItems.length > 0) {
        lines.push('');
        msg.structured.rankedItems.forEach((item) => {
          lines.push(`- ${item.label}: ${item.formattedValue}${item.share ? ` (${item.share})` : ''}`);
        });
      }
      if (msg.structured.kpis.length > 0) {
        lines.push('');
        lines.push('Key Metrics:');
        msg.structured.kpis.forEach((kpi) => lines.push(`- ${kpi.label}: ${kpi.value}`));
      }
      if (msg.structured.insights.length > 0) {
        lines.push('');
        lines.push('Key Takeaways:');
        msg.structured.insights.forEach((ins) => lines.push(`• ${ins}`));
      }
      if (msg.structured.verification) {
        lines.push('');
        lines.push(
          `Verification: ${msg.structured.verification.status} | Operation: ${msg.structured.verification.operation} | Rows evaluated: ${msg.structured.verification.rowsEvaluated.toLocaleString()} | Reconciled: ${msg.structured.verification.reconciled ? 'Yes' : 'No'}`,
        );
      }
    } else {
      lines.push(msg.text);
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedId(msg.id);
      showToast('Analysis copied to clipboard');
      window.setTimeout(() => setCopiedId((prev) => (prev === msg.id ? null : prev)), 1500);
    } catch {
      showToast('Unable to copy text');
    }
  };

  const handleAttachFile = async (file: File | undefined) => {
    if (!file) return;
    setUploadingFile(true);
    try {
      const ds = await parseUploadedFile(file);
      addUploadedDataset(ds);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to parse file');
    } finally {
      setUploadingFile(false);
    }
  };

  const handleCancel = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  };

  const insertPrompt = (promptText: string) => {
    setInput(promptText);
    textareaRef.current?.focus();
  };

  const handleSubmit = async (rawPrompt?: string, options?: { replaceErrorId?: string }) => {
    const question = (rawPrompt ?? input).trim();
    if (!question || loading) return;

    if (question.length > 2000) {
      showToast('Question is limited to 2,000 characters.');
      return;
    }

    const now = new Date();
    const timeLabel = now.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

    const isRetry = Boolean(options?.replaceErrorId);
    const userMsg: ConversationMessage = {
      id: `msg-u-${Date.now()}`,
      role: 'user',
      text: question,
      timestamp: timeLabel,
      datasetName: activeDataset.name,
    };

    const historySource = isRetry
      ? conversation.filter((m) => m.id !== options?.replaceErrorId)
      : conversation;

    if (isRetry && options?.replaceErrorId) {
      setConversation(conversation.filter((m) => m.id !== options.replaceErrorId));
    } else {
      appendMessages([userMsg]);
      setInput('');
    }

    setLoading(true);
    setStageIndex(0);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const historyPayload = historySource
        .filter((m) => !m.isError && !m.isSamplePreview)
        .slice(-4)
        .map((m) => ({
          role: m.role,
          text: m.structured ? `${m.structured.title}: ${m.structured.summary}` : m.text,
        }));

      const res = await apiFetch(
        '/api/analyze',
        {
          method: 'POST',
          signal: controller.signal,
          body: JSON.stringify({
            question,
            model: activeModelId,
            datasetName: activeDataset.name,
            rowCount: activeDataset.rows.length,
            columns: activeDataset.columns.map((c) => ({
              name: c.name,
              type: c.dtype,
              kind: c.kind,
              missing: c.missing,
              uniqueCount: c.uniqueCount,
            })),
            rows: activeDataset.rows.slice(0, 2000),
            summaryStats: analytics.summaryForAI,
            sampleRows: activeDataset.rows.slice(0, 12),
            history: historyPayload,
          }),
        },
        false,
      );

      let payload: { result?: AnalystResponseData; error?: string } = {};
      try {
        payload = (await res.json()) as { result?: AnalystResponseData; error?: string };
      } catch {
        payload = {};
      }

      if (!res.ok || !payload.result) {
        if (res.status === 503 || res.status === 403 || res.status === 0) {
          void recheckHealth();
        }
        const errMsg: ConversationMessage = {
          id: `msg-e-${Date.now()}`,
          role: 'assistant',
          text:
            payload.error ||
            (res.status === 429
              ? 'Rate limit reached. Please wait a moment and retry.'
              : 'Could not complete analysis. Please verify your query and try again.'),
          timestamp: timeLabel,
          datasetName: activeDataset.name,
          isError: true,
          retryQuestion: question,
        };
        appendMessages([errMsg]);
        return;
      }

      const verifiedCount = payload.result.verification?.rowsEvaluated;
      const assistantMsg: ConversationMessage = {
        id: `msg-a-${Date.now()}`,
        role: 'assistant',
        text: payload.result.summary,
        timestamp: timeLabel,
        datasetName: activeDataset.name,
        verifiedRowCount: verifiedCount,
        structured: payload.result,
      };

      appendMessages([assistantMsg]);

      // Only record real supported/partial analyses (not failed errors) in history
      if (payload.result.verification?.status !== 'Unsupported') {
        const lower = question.toLowerCase();
        const category =
          lower.includes('trend') || lower.includes('month')
            ? 'trend'
            : lower.includes('margin') || lower.includes('profit')
              ? 'margin'
              : lower.includes('customer') || lower.includes('segment')
                ? 'users'
                : 'bar';

        const recordedMessages = isRetry ? [userMsg, assistantMsg] : [userMsg, assistantMsg];
        addHistoryItem({
          id: `hist-${Date.now()}`,
          question: question.length > 56 ? `${question.slice(0, 56)}…` : question,
          datasetName: activeDataset.name,
          dateLabel: formatTimestamp(now),
          dateIso: now.toISOString(),
          status: 'Completed',
          category,
          summary: payload.result.summary,
          messages: recordedMessages,
          verification: payload.result.verification,
        });
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        appendMessages([
          {
            id: `msg-e-${Date.now()}`,
            role: 'assistant',
            text: 'Analysis request was canceled before completion.',
            timestamp: timeLabel,
            datasetName: activeDataset.name,
            isError: true,
            retryQuestion: question,
          },
        ]);
      } else {
        void recheckHealth();
        appendMessages([
          {
            id: `msg-e-${Date.now()}`,
            role: 'assistant',
            text: 'Network error while reaching the AI Analyst server. Check your connection and try again.',
            timestamp: timeLabel,
            datasetName: activeDataset.name,
            isError: true,
            retryQuestion: question,
          },
        ]);
      }
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
    }
  };

  const getHistoryItemBadge = (item: AnalysisHistoryItem) => {
    const isSample = item.messages.some((m) => m.isSamplePreview);
    if (isSample) {
      return <Badge tone="warning">Preview</Badge>;
    }
    if (item.verification?.status === 'Verified') {
      return <Badge tone="success">Verified</Badge>;
    }
    if (item.verification?.status === 'Partial') {
      return <Badge tone="warning">Partial</Badge>;
    }
    return <Badge tone="neutral">{item.status}</Badge>;
  };

  const showReportsShortcut = input.trim().toLowerCase().includes('report');

  return (
    <div className="flex flex-col gap-5 min-h-[calc(100vh-112px)]">
      {/* A. AI Analyst Context Header */}
      <section className="bg-surface border border-border rounded-lg p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          <div className="w-11 h-11 rounded-lg bg-primary-container text-on-primary-container border border-indigo/40 flex items-center justify-center shrink-0">
            <Sparkles className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-headline-lg text-on-surface tracking-tight">AI Analyst</h1>
              <Badge tone="secondary">
                {activeProviderName} · {activeModelMeta.shortLabel}
              </Badge>
            </div>
            <p className="text-body-md text-on-surface-muted mt-0.5">
              Ask questions about your data in natural language with deterministic verification.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <label className="sr-only" htmlFor="ai-analyst-model">
            AI model
          </label>
          <div className="px-3 py-1.5 rounded-lg bg-surface-secondary border border-border flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-secondary shrink-0" aria-hidden="true" />
            <select
              id="ai-analyst-model"
              value={activeModelId}
              onChange={(e) => updateSettings({ selectedModel: e.target.value })}
              className="bg-transparent text-label-md text-on-surface focus:outline-none cursor-pointer max-w-[175px] truncate"
            >
              <optgroup label="OpenAI" className="bg-surface text-on-surface">
                {availableModels
                  .filter((m) => m.provider === 'openai')
                  .map((m) => (
                    <option key={m.id} value={m.id} className="bg-surface text-on-surface">
                      {m.shortLabel}
                    </option>
                  ))}
              </optgroup>
              <optgroup label="Gemini" className="bg-surface text-on-surface">
                {availableModels
                  .filter((m) => m.provider !== 'openai')
                  .map((m) => (
                    <option key={m.id} value={m.id} className="bg-surface text-on-surface">
                      {m.shortLabel}
                    </option>
                  ))}
              </optgroup>
            </select>
          </div>

          <label className="sr-only" htmlFor="ai-analyst-dataset">
            Active dataset
          </label>
          <div className="px-3 py-1.5 rounded-lg bg-surface-secondary border border-border flex items-center gap-2">
            <FileSpreadsheet className="w-4 h-4 text-indigo shrink-0" aria-hidden="true" />
            <select
              id="ai-analyst-dataset"
              value={activeDataset.id}
              onChange={(e) => setActiveDatasetId(e.target.value)}
              className="bg-transparent text-mono-md text-on-surface focus:outline-none cursor-pointer max-w-[200px] truncate"
            >
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id} className="bg-surface text-on-surface">
                  {ds.name} ({ds.rows.length.toLocaleString()} rows)
                </option>
              ))}
            </select>
          </div>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => setHistoryOpen(true)}
            aria-label="Open recent analysis history"
          >
            <History className="w-3.5 h-3.5" aria-hidden="true" />
            <span>History ({history.length})</span>
          </Button>

          <Button
            variant="secondary"
            size="sm"
            onClick={() => (conversation.length === 0 ? restoreSampleConversation() : startNewConversation())}
          >
            {conversation.length === 0 ? 'Load Sample Preview' : 'New Conversation'}
          </Button>
        </div>
      </section>

      {/* Live Service Readiness Banner */}
      {!activeProviderReady && (
        <section
          role="status"
          className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 ${
            health.status === 'offline'
              ? 'bg-error-container border-error/40 text-on-error-container'
              : 'bg-warning-container border-warning/40 text-on-warning-container'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="text-body-md leading-snug">
              {health.status === 'offline'
                ? `Unable to reach the analysis backend (${health.apiBaseUrl}). Check the server or API URL in Settings.`
                : `Live ${activeProviderName} analysis is unavailable because ${activeProviderSecret} is not configured on the server. Add it in Settings > Secrets (or switch to a configured provider).`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <Button variant="secondary" size="sm" loading={checkingHealth} onClick={() => void handleRecheckHealth()}>
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              Recheck
            </Button>
            <Button variant="secondary" size="sm" onClick={() => setRoute('settings')}>
              Open Settings
            </Button>
          </div>
        </section>
      )}

      {/* B. Conversation Thread or Empty State */}
      <div className="flex-1 flex flex-col gap-5">
        {conversation.length === 0 && !loading ? (
          <section className="bg-surface border border-border rounded-lg p-8 lg:p-10 flex flex-col items-center justify-center text-center gap-4 min-h-[320px]">
            <div className="w-12 h-12 rounded-lg bg-primary-container text-on-primary-container border border-indigo/30 flex items-center justify-center">
              <Sparkles className="w-6 h-6" aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-1.5 max-w-lg">
              <h2 className="text-headline-md text-on-surface">Start a new analytical session</h2>
              <p className="text-body-md text-on-surface-muted leading-relaxed">
                Ask DataPilot AI about trends, rankings, distributions, or profit margins on{' '}
                <span className="font-mono text-on-surface">{activeDataset.name}</span>{' '}
                ({activeDataset.rows.length.toLocaleString()} indexed rows ready for calculation).
              </p>
            </div>

            {activeDataset.columns.length > 0 && (
              <div className="flex flex-col items-center gap-2 max-w-2xl pt-2">
                <span className="text-label-sm text-on-surface-muted">
                  Explore available columns (click to draft a question):
                </span>
                <div className="flex flex-wrap justify-center gap-2">
                  {activeDataset.columns.slice(0, 10).map((col) => (
                    <button
                      key={col.name}
                      type="button"
                      onClick={() => insertPrompt(buildColumnPrompt(col, activeDataset.columns))}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-secondary border border-border hover:border-indigo/70 text-label-sm text-on-surface transition-colors cursor-pointer"
                    >
                      <span className="font-mono">{col.name}</span>
                      <span className="text-on-surface-muted">{col.kind}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>
        ) : (
          <section className="flex flex-col gap-5">
            {conversation.map((msg) => {
              if (msg.role === 'user') {
                const senderName = user?.displayName || 'You';
                const senderInitial = senderName[0]?.toUpperCase() || 'Y';
                return (
                  <div key={msg.id} className="flex justify-end">
                    <div className="max-w-2xl bg-primary-container border border-indigo/40 rounded-lg px-5 py-4 flex items-start gap-3">
                      <div className="w-8 h-8 rounded-full bg-primary text-on-primary flex items-center justify-center text-label-md shrink-0">
                        {senderInitial}
                      </div>
                      <div className="min-w-0">
                        <p className="text-label-sm text-on-primary-container mb-1">
                          {senderName} · {msg.timestamp}
                        </p>
                        <p className="text-body-lg text-on-surface leading-relaxed">{msg.text}</p>
                      </div>
                    </div>
                  </div>
                );
              }

              if (msg.isError) {
                return (
                  <article
                    key={msg.id}
                    className="bg-error-container border border-error/40 rounded-lg p-5 flex flex-wrap items-start justify-between gap-3 text-on-error-container"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="flex flex-col gap-1 min-w-0">
                        <h2 className="text-title-md">Analysis could not be completed</h2>
                        <p className="text-body-md leading-relaxed">{msg.text}</p>
                      </div>
                    </div>
                    {msg.retryQuestion && (
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={loading}
                        onClick={() => void handleSubmit(msg.retryQuestion, { replaceErrorId: msg.id })}
                        className="border-error/40 hover:border-error"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        Retry
                      </Button>
                    )}
                  </article>
                );
              }

              const structured = msg.structured;
              if (!structured) {
                return (
                  <article key={msg.id} className="bg-surface border border-border rounded-lg p-5">
                    <p className="text-body-md text-on-surface leading-relaxed">{msg.text}</p>
                  </article>
                );
              }

              const isUnsupported = structured.verification?.status === 'Unsupported';

              if (isUnsupported) {
                return (
                  <article
                    key={msg.id}
                    className="bg-surface border border-warning/40 rounded-lg p-5 lg:p-6 flex flex-col gap-4"
                  >
                    <header className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-border">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-9 h-9 rounded-lg bg-warning-container text-on-warning-container border border-warning/40 flex items-center justify-center shrink-0">
                          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-title-md text-on-surface">{structured.title}</span>
                            <Badge tone="warning">Unsupported Question</Badge>
                          </div>
                          <p className="text-label-md text-on-surface-muted mt-0.5">
                            No metrics were estimated or fabricated for this query.
                          </p>
                        </div>
                      </div>
                    </header>

                    <p className="text-body-md text-on-surface leading-relaxed">{structured.summary}</p>

                    {structured.verification?.notes && (
                      <div className="bg-warning-container/40 border border-warning/30 rounded-lg p-3.5 text-label-md text-on-warning-container">
                        {structured.verification.notes}
                      </div>
                    )}

                    {structured.verification?.executionTrace && structured.verification.executionTrace.length > 0 && (
                      <details className="bg-surface-secondary border border-border rounded-lg p-3 text-label-sm">
                        <summary className="cursor-pointer font-medium text-on-surface flex items-center justify-between gap-2 select-none">
                          <span>Agent Pipeline &amp; Tool Trace ({structured.verification.executionTrace.length} steps)</span>
                          {typeof structured.verification.responseTimeMs === 'number' && (
                            <span className="font-mono text-on-surface-muted tabular-nums">
                              {structured.verification.responseTimeMs} ms
                            </span>
                          )}
                        </summary>
                        <ol className="mt-2.5 pt-2.5 border-t border-border/60 flex flex-col gap-2">
                          {structured.verification.executionTrace.map((t, idx) => (
                            <li key={`${t.step}-${idx}`} className="flex flex-col gap-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-medium text-on-surface">
                                  {idx + 1}. {t.step}
                                </span>
                                <span
                                  className={`font-mono ${
                                    t.status === 'blocked'
                                      ? 'text-on-error-container'
                                      : t.status === 'warning'
                                        ? 'text-on-warning-container'
                                        : 'text-on-success-container'
                                  }`}
                                >
                                  {t.status}
                                  {typeof t.durationMs === 'number' ? ` · ${t.durationMs}ms` : ''}
                                </span>
                              </div>
                              <p className="text-on-surface-muted leading-relaxed">{t.summary}</p>
                              {t.output && (
                                <code className="text-[11px] font-mono text-on-surface-muted bg-surface px-2 py-1 rounded border border-border/60 overflow-x-auto">
                                  {t.output}
                                </code>
                              )}
                            </li>
                          ))}
                        </ol>
                      </details>
                    )}

                    {activeDataset.columns.length > 0 && (
                      <div className="flex flex-col gap-2">
                        <span className="text-label-sm text-on-surface-muted">
                          Try asking about these available columns in {activeDataset.name}:
                        </span>
                        <div className="flex flex-wrap gap-2">
                          {activeDataset.columns.slice(0, 12).map((col) => (
                            <button
                              key={col.name}
                              type="button"
                              onClick={() => insertPrompt(buildColumnPrompt(col, activeDataset.columns))}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-surface-secondary border border-border hover:border-indigo/70 text-label-sm text-on-surface transition-colors cursor-pointer"
                            >
                              <span className="font-mono">{col.name}</span>
                              <span className="text-on-surface-muted">{col.kind}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </article>
                );
              }

              return (
                <article
                  key={msg.id}
                  className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-5"
                >
                  <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary-container border border-indigo/40 flex items-center justify-center shrink-0">
                        <Bot className="w-5 h-5" aria-hidden="true" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-title-md text-on-surface">DataPilot AI Analyst</span>
                          {msg.isSamplePreview ? (
                            <Badge tone="warning">Sample Preview · Not Live Result</Badge>
                          ) : structured.verification ? (
                            <Badge
                              tone={
                                structured.verification.status === 'Verified'
                                  ? 'success'
                                  : structured.verification.status === 'Partial'
                                    ? 'warning'
                                    : 'error'
                              }
                            >
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="tabular-nums">
                                {structured.verification.status} ·{' '}
                                {structured.verification.rowsEvaluated.toLocaleString()} rows
                              </span>
                            </Badge>
                          ) : null}
                        </div>
                        <p className="text-label-md text-on-surface-muted truncate mt-0.5">
                          {structured.executionNote}
                        </p>
                      </div>
                    </div>

                    <Button variant="secondary" size="sm" onClick={() => void handleCopy(msg)}>
                      <Copy className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{copiedId === msg.id ? 'Copied' : 'Copy'}</span>
                    </Button>
                  </header>

                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* Left: Summary, Ranked Metrics, KPI Callouts & Verification */}
                    <div className="lg:col-span-5 flex flex-col gap-4">
                      <div>
                        <p className="text-body-lg text-on-surface leading-relaxed mb-3">
                          {structured.summary}
                        </p>
                        {structured.rankedItems.length > 0 && (
                          <ul className="divide-y divide-border bg-surface-secondary border border-border rounded-lg px-4 max-h-[360px] overflow-y-auto">
                            {structured.rankedItems.map((item, idx) => (
                              <li
                                key={`${item.label}-${idx}`}
                                className="py-2.5 flex items-center justify-between gap-3"
                              >
                                <span className="text-body-md font-medium text-on-surface truncate">
                                  {item.label}
                                </span>
                                <div className="flex items-center gap-2 shrink-0">
                                  {item.share && (
                                    <span className="text-label-sm text-on-surface-muted tabular-nums">
                                      {item.share}
                                    </span>
                                  )}
                                  <span className="font-mono text-mono-md text-on-surface tabular-nums text-right">
                                    {item.formattedValue}
                                  </span>
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>

                      {structured.kpis.length > 0 && (
                        <div className="grid grid-cols-2 gap-3">
                          {structured.kpis.map((kpi, idx) => (
                            <div
                              key={`${kpi.label}-${idx}`}
                              className={`bg-surface-secondary border border-border rounded-lg p-3.5 ${
                                structured.kpis.length % 2 === 1 && idx === structured.kpis.length - 1
                                  ? 'col-span-2'
                                  : ''
                              }`}
                            >
                              <div className="text-label-sm text-on-surface-muted truncate">{kpi.label}</div>
                              <div
                                className={`text-headline-md tabular-nums mt-1 ${
                                  kpi.tone === 'accent'
                                    ? 'text-on-secondary-container'
                                    : kpi.tone === 'positive'
                                      ? 'text-on-success-container'
                                      : 'text-on-surface'
                                }`}
                              >
                                {kpi.value}
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {structured.insights.length > 0 && (
                        <div className="pt-1">
                          <h3 className="text-label-md text-on-surface-muted mb-2">Key takeaways</h3>
                          <ul className="flex flex-col gap-1.5 text-body-md text-on-surface-muted leading-relaxed">
                            {structured.insights.map((ins, idx) => (
                              <li key={idx} className="flex gap-2">
                                <span className="text-indigo shrink-0">•</span>
                                <span>{ins}</span>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}

                      {structured.verification ? (
                        <div className="bg-surface-secondary border border-border rounded-lg p-3.5 flex flex-col gap-1.5 text-label-sm">
                          <div className="flex items-center justify-between gap-2">
                            <span className="inline-flex items-center gap-1.5 font-medium text-on-surface">
                              <ShieldCheck className="w-3.5 h-3.5 text-indigo shrink-0" aria-hidden="true" />
                              Calculation Verification
                            </span>
                            <span className="font-mono text-on-surface-muted">
                              {structured.verification.operation}
                            </span>
                          </div>
                          {structured.verification.notes && (
                            <p className="text-on-surface-muted leading-relaxed">
                              {structured.verification.notes}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-on-surface-muted tabular-nums pt-1 border-t border-border/60">
                            <span>Rows: {structured.verification.rowsEvaluated.toLocaleString()}</span>
                            <span>
                              Reconciled: {structured.verification.reconciled ? 'Yes' : 'No'}
                            </span>
                            {typeof structured.verification.responseTimeMs === 'number' && (
                              <span>Latency: {structured.verification.responseTimeMs} ms</span>
                            )}
                            {structured.verification.columnsChecked.length > 0 && (
                              <span className="font-mono">
                                Columns: {structured.verification.columnsChecked.join(', ')}
                              </span>
                            )}
                          </div>
                          {structured.verification.executionTrace && structured.verification.executionTrace.length > 0 && (
                            <details className="pt-2 mt-1 border-t border-border/60">
                              <summary className="cursor-pointer font-medium text-on-surface hover:text-indigo transition-colors select-none">
                                View Agent Steps &amp; Tool Outputs ({structured.verification.executionTrace.length} steps)
                              </summary>
                              <ol className="mt-2 flex flex-col gap-2">
                                {structured.verification.executionTrace.map((t, idx) => (
                                  <li key={`${t.step}-${idx}`} className="flex flex-col gap-0.5 pl-2 border-l border-border">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-medium text-on-surface">
                                        {idx + 1}. {t.step}
                                      </span>
                                      <span
                                        className={`font-mono ${
                                          t.status === 'blocked'
                                            ? 'text-on-error-container'
                                            : t.status === 'warning'
                                              ? 'text-on-warning-container'
                                              : 'text-on-success-container'
                                        }`}
                                      >
                                        {t.status}
                                        {typeof t.durationMs === 'number' ? ` · ${t.durationMs}ms` : ''}
                                      </span>
                                    </div>
                                    <p className="text-on-surface-muted leading-relaxed">{t.summary}</p>
                                    {t.output && (
                                      <code className="text-[11px] font-mono text-on-surface-muted bg-surface px-2 py-1 rounded border border-border/60 overflow-x-auto">
                                        {t.output}
                                      </code>
                                    )}
                                  </li>
                                ))}
                              </ol>
                            </details>
                          )}
                        </div>
                      ) : msg.isSamplePreview ? (
                        <div className="bg-warning-container/40 border border-warning/30 rounded-lg p-3 text-label-sm text-on-warning-container">
                          Static layout preview illustrating structured BI output. Submit a question below to run a live verified analysis on your dataset.
                        </div>
                      ) : null}
                    </div>

                    {/* Right: Embedded Dual Visualizations */}
                    <div className="lg:col-span-7 flex flex-col gap-4">
                      {structured.primaryChart && (
                        <div className="bg-surface-secondary border border-border rounded-lg p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                            <h2 className="text-title-md text-on-surface min-w-0">
                              {structured.primaryChart.title}
                            </h2>
                            <span className="text-label-sm text-on-surface-muted whitespace-nowrap">
                              {structured.primaryChart.subtitle}
                            </span>
                          </div>
                          <DynamicChart
                            type={structured.primaryChart.type}
                            data={structured.primaryChart.data}
                            valuePrefix={structured.primaryChart.valuePrefix}
                            valueSuffix={structured.primaryChart.valueSuffix}
                            xLabel={structured.primaryChart.xLabel}
                            yLabel={structured.primaryChart.yLabel}
                            height={structured.secondaryChart ? 186 : 240}
                            lineColor="#06B6D4"
                          />
                          {structured.chartRationale && (
                            <p className="mt-2.5 pt-2 border-t border-border/60 text-label-sm text-on-surface-muted">
                              <span className="font-medium text-on-surface">Why this chart:</span>{' '}
                              {structured.chartRationale}
                            </p>
                          )}
                        </div>
                      )}

                      {structured.secondaryChart && (
                        <div className="bg-surface-secondary border border-border rounded-lg p-4">
                          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                            <h2 className="text-title-md text-on-surface min-w-0">
                              {structured.secondaryChart.title}
                            </h2>
                            <span className="text-label-sm text-on-surface-muted whitespace-nowrap">
                              {structured.secondaryChart.subtitle}
                            </span>
                          </div>
                          <DynamicChart
                            type={structured.secondaryChart.type}
                            data={structured.secondaryChart.data}
                            valuePrefix={structured.secondaryChart.valuePrefix}
                            valueSuffix={structured.secondaryChart.valueSuffix}
                            xLabel={structured.secondaryChart.xLabel}
                            yLabel={structured.secondaryChart.yLabel}
                            height={156}
                            lineColor="#06B6D4"
                            showArea={false}
                          />
                        </div>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}

            {loading && (
              <article
                className="bg-surface border border-border rounded-lg p-5 flex flex-wrap items-center justify-between gap-4"
                role="status"
                aria-live="polite"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <Loader2 className="w-5 h-5 text-indigo animate-spin shrink-0" aria-hidden="true" />
                  <div className="min-w-0">
                    <p className="text-title-md text-on-surface">
                      Analyzing {activeDataset.name}…
                    </p>
                    <p className="text-label-md text-on-surface-muted">
                      {ANALYSIS_STAGES[stageIndex]}
                    </p>
                  </div>
                </div>
                <Button variant="secondary" size="sm" onClick={handleCancel}>
                  <Square className="w-3 h-3 shrink-0" aria-hidden="true" />
                  Cancel
                </Button>
              </article>
            )}
          </section>
        )}
        <div ref={endRef} />
      </div>

      {/* C. Suggested Prompts & Sticky Input Composer */}
      <section className="bg-surface border border-border rounded-lg p-4 flex flex-col gap-3 sticky bottom-4 shadow-lg">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-label-sm text-on-surface-muted mr-1">Suggested:</span>
          {suggestedPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => insertPrompt(prompt)}
              className="px-3 py-1 rounded-full bg-surface-secondary border border-border text-on-surface hover:border-indigo/70 text-label-md whitespace-nowrap transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
          {showReportsShortcut && (
            <button
              type="button"
              onClick={() => setRoute('reports')}
              className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-primary-container border border-indigo/40 text-on-primary-container text-label-md whitespace-nowrap hover:bg-indigo hover:text-on-primary transition-colors cursor-pointer"
            >
              <span>Open Reports</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
          className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3"
        >
          <div className="flex-1 relative">
            <textarea
              ref={textareaRef}
              rows={2}
              maxLength={2000}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSubmit();
                }
              }}
              placeholder={`Ask a question about ${activeDataset.name}...`}
              aria-label="Analytical question"
              className="w-full px-4 py-2.5 pr-11 rounded-lg bg-surface-secondary border border-border text-on-surface text-body-md placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none resize-none"
            />
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.tsv,.xlsx,.xls"
              onChange={(e) => {
                void handleAttachFile(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploadingFile}
              onClick={() => fileInputRef.current?.click()}
              aria-label="Attach dataset"
              title="Attach CSV, TSV, or Excel dataset"
              className="absolute right-3 bottom-3 text-on-surface-muted hover:text-on-surface disabled:opacity-50 cursor-pointer"
            >
              {uploadingFile ? (
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              ) : (
                <Paperclip className="w-4 h-4" aria-hidden="true" />
              )}
            </button>
          </div>
          <Button
            type="submit"
            variant="primary"
            disabled={loading || !input.trim()}
            loading={loading}
            className="py-2.5 px-5"
          >
            {!loading && <Send className="w-4 h-4 shrink-0" aria-hidden="true" />}
            <span>Analyze</span>
          </Button>
        </form>
      </section>

      {/* D. Recent Sessions History Drawer */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 bg-background/80 backdrop-blur-[2px] flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Recent analysis history"
          onClick={() => setHistoryOpen(false)}
        >
          <aside
            className="w-full max-w-md bg-sidebar border-l border-border h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <header className="px-5 py-4 border-b border-border flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-headline-md text-on-surface">Recent Analyses</h2>
                <p className="text-label-sm text-on-surface-muted">
                  Reload a saved query or preview session.
                </p>
              </div>
              <Button
                variant="icon"
                size="sm"
                onClick={() => setHistoryOpen(false)}
                aria-label="Close history drawer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </Button>
            </header>

            <div className="p-4 border-b border-border">
              <div className="relative">
                <Search
                  className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Filter saved analyses..."
                  aria-label="Filter saved analyses"
                  className="pl-9"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {filteredHistory.length === 0 ? (
                <div className="text-center py-10 text-body-md text-on-surface-muted">
                  No matching analyses found.
                </div>
              ) : (
                filteredHistory.map((item) => (
                  <article
                    key={item.id}
                    className="bg-surface border border-border rounded-lg p-3.5 flex flex-col gap-2 hover:border-indigo/60 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          openHistoryInAnalyst(item);
                          setHistoryOpen(false);
                        }}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <p className="text-title-md text-on-surface line-clamp-1">{item.question}</p>
                        <p className="text-label-sm text-on-surface-muted mt-0.5 truncate">
                          <span className="font-mono">{item.datasetName}</span> · {item.dateLabel}
                        </p>
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteHistoryItem(item.id)}
                        aria-label={`Delete ${item.question}`}
                        className="p-1 rounded text-on-surface-muted hover:text-error hover:bg-error-container/50 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <p className="text-label-md text-on-surface-muted line-clamp-2">{item.summary}</p>
                    <div className="flex items-center justify-between gap-2 pt-1">
                      {getHistoryItemBadge(item)}
                      <button
                        type="button"
                        onClick={() => {
                          openHistoryInAnalyst(item);
                          setHistoryOpen(false);
                        }}
                        className="text-label-sm text-indigo hover:underline cursor-pointer"
                      >
                        Load thread
                      </button>
                    </div>
                  </article>
                ))
              )}
            </div>

            <footer className="p-4 border-t border-border">
              <Button
                variant="secondary"
                className="w-full"
                onClick={() => {
                  setHistoryOpen(false);
                  setRoute('analysis-history');
                }}
              >
                View Full Analysis History
              </Button>
            </footer>
          </aside>
        </div>
      )}
    </div>
  );
}
