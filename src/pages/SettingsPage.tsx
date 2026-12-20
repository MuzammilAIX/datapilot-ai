import { useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
  Zap,
} from 'lucide-react';
import { Badge, Button } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';
import { GEMINI_MODELS, getGeminiModelOption, resolveGeminiModel } from '../lib/geminiModels';

export function SettingsPage() {
  const {
    user,
    authLoading,
    signIn,
    signOutUser,
    health,
    recheckHealth,
    settings,
    updateSettings,
    setRoute,
    showToast,
  } = useWorkspace();

  const [checking, setChecking] = useState(false);
  const [verifyingModel, setVerifyingModel] = useState(false);
  const [verifyResult, setVerifyResult] = useState<{
    ok: boolean;
    model: string;
    latencyMs?: number;
    message: string;
  } | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const availableModels = health.models?.length ? health.models : GEMINI_MODELS;
  const activeModelId = resolveGeminiModel(settings.selectedModel, health.model);
  const activeModelMeta = getGeminiModelOption(activeModelId);

  const handleRecheck = async () => {
    setChecking(true);
    const start = performance.now();
    const result = await recheckHealth();
    setLatencyMs(Math.round(performance.now() - start));
    setChecking(false);
    if (result.status === 'operational') {
      showToast('Gemini backend connection verified');
    } else if (result.status === 'degraded') {
      showToast('Server is running; GEMINI_API_KEY is not configured');
    } else {
      showToast('Unable to reach backend health endpoint');
    }
  };

  const handleVerifyModel = async () => {
    setVerifyingModel(true);
    setVerifyResult(null);
    try {
      const res = await apiFetch(
        '/api/ai/verify',
        {
          method: 'POST',
          body: JSON.stringify({ model: activeModelId }),
        },
        false,
      );
      const data = (await res.json()) as {
        ok?: boolean;
        model?: string;
        latencyMs?: number;
        reply?: string;
        error?: string;
      };
      if (res.ok && data.ok) {
        setVerifyResult({
          ok: true,
          model: data.model || activeModelId,
          latencyMs: data.latencyMs,
          message: `${activeModelMeta.label} responded (${data.latencyMs ?? 0} ms).`,
        });
        showToast(`${activeModelMeta.label} connection verified`);
      } else {
        setVerifyResult({
          ok: false,
          model: data.model || activeModelId,
          latencyMs: data.latencyMs,
          message: data.error || 'Could not verify the selected AI model.',
        });
      }
    } catch {
      setVerifyResult({
        ok: false,
        model: activeModelId,
        message: 'Network error while verifying model connectivity.',
      });
    } finally {
      setVerifyingModel(false);
    }
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(health.apiBaseUrl);
      setCopiedUrl(true);
      showToast('API endpoint copied');
      window.setTimeout(() => setCopiedUrl(false), 1500);
    } catch {
      showToast('Could not copy API URL');
    }
  };

  const statusTone: {
    badgeTone: 'success' | 'warning' | 'error';
    label: string;
    healthText: string;
    healthColor: string;
    badge: string;
  } =
    health.status === 'operational'
      ? {
          badgeTone: 'success',
          label: 'Connected',
          healthText: `Healthy (${health.httpStatus} OK)`,
          healthColor: 'text-on-success-container',
          badge: 'Operational',
        }
      : health.status === 'degraded'
        ? {
            badgeTone: 'warning',
            label: 'Key Missing',
            healthText: `Reachable (${health.httpStatus}) · Secret Required`,
            healthColor: 'text-on-warning-container',
            badge: 'Setup Needed',
          }
        : {
            badgeTone: 'error',
            label: 'Offline',
            healthText: 'Unreachable',
            healthColor: 'text-on-error-container',
            badge: 'Offline',
          };

  return (
    <div className="flex flex-col gap-6">
      <section>
        <h1 className="text-headline-lg text-on-surface tracking-tight">Settings</h1>
        <p className="text-body-md text-on-surface-muted mt-1">
          Configure your workspace preferences, account sync, and server-managed Gemini integration.
        </p>
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left Column: Gemini Configuration + Workspace Preferences */}
        <div className="lg:col-span-7 flex flex-col gap-5">
          {/* A. Gemini API Configuration (Server-managed secret — zero client-side key input) */}
          <article className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-4">
            <header className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-border">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-lg bg-primary-container text-on-primary-container border border-indigo/30 flex items-center justify-center shrink-0">
                  <KeyRound className="w-5 h-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2 className="text-headline-md text-on-surface">AI Provider Configuration</h2>
                  <p className="text-body-md text-on-surface-muted">
                    Use your server-managed OpenAI or Gemini API key and choose a model
                  </p>
                </div>
              </div>
              <Badge tone={statusTone.badgeTone} dot>
                {statusTone.label}
              </Badge>
            </header>

            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg bg-surface-secondary border border-border flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-label-md text-on-surface">OpenAI Secret</div>
                    <div className="font-mono text-mono-md text-on-surface-muted mt-0.5 truncate">
                      OPENAI_API_KEY
                    </div>
                  </div>
                  <Badge tone={health.openaiConfigured ? 'success' : 'neutral'}>
                    {health.openaiConfigured ? 'Configured' : 'Not set'}
                  </Badge>
                </div>
                <div className="p-4 rounded-lg bg-surface-secondary border border-border flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-label-md text-on-surface">Gemini Secret</div>
                    <div className="font-mono text-mono-md text-on-surface-muted mt-0.5 truncate">
                      GEMINI_API_KEY
                    </div>
                  </div>
                  <Badge tone={health.geminiConfigured ? 'success' : 'neutral'}>
                    {health.geminiConfigured ? 'Configured' : 'Not set'}
                  </Badge>
                </div>
              </div>

              <div className="p-4 rounded-lg bg-surface-secondary border border-border flex items-start gap-3">
                <ShieldCheck
                  className="w-5 h-5 text-on-success-container shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="text-body-md text-on-surface-muted leading-relaxed">
                  <p className="text-on-surface font-medium mb-1">
                    Secure server-side key management
                  </p>
                  <p>
                    API keys are never entered in the browser or stored in localStorage. To use your
                    paid OpenAI plan, add{' '}
                    <span className="font-mono text-mono-md text-on-surface">OPENAI_API_KEY</span>{' '}
                    (or <span className="font-mono text-mono-md text-on-surface">GEMINI_API_KEY</span>{' '}
                    for Gemini) in <span className="text-on-surface font-medium">Settings &gt; Secrets</span>,
                    select a model below, then click <span className="text-on-surface font-medium">Recheck Connection</span>.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-label-md text-on-surface">Active AI Model</span>
                  <Badge tone={activeModelMeta.provider === 'openai' ? 'primary' : 'secondary'}>
                    {activeModelMeta.provider === 'openai' ? 'OpenAI' : 'Gemini'}
                  </Badge>
                </div>
                <div
                  role="radiogroup"
                  aria-label="AI model selection"
                  className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5"
                >
                  {availableModels.map((m) => {
                    const selected = m.id === activeModelId;
                    const providerLabel = m.provider === 'openai' ? 'OpenAI' : 'Gemini';
                    return (
                      <button
                        key={m.id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          updateSettings({ selectedModel: m.id });
                          setVerifyResult(null);
                        }}
                        className={`text-left p-3 rounded-lg border transition-colors cursor-pointer flex flex-col gap-1 ${
                          selected
                            ? 'bg-primary-container/70 border-indigo text-on-surface'
                            : 'bg-surface-secondary border-border text-on-surface hover:border-indigo/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-label-md font-medium text-on-surface truncate">
                            {m.shortLabel}
                          </span>
                          <Badge tone={selected ? 'primary' : 'neutral'}>
                            {selected ? 'Active' : providerLabel}
                          </Badge>
                        </div>
                        <span className="font-mono text-label-sm text-on-secondary-container truncate">
                          {m.id}
                        </span>
                        <span className="text-label-sm text-on-surface-muted leading-snug">
                          {m.description}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {verifyResult && (
                <div
                  role="status"
                  className={`p-3 rounded-lg border text-body-md flex items-start gap-2.5 ${
                    verifyResult.ok
                      ? 'bg-success-container/60 border-success/40 text-on-success-container'
                      : 'bg-error-container/70 border-error/40 text-on-error-container'
                  }`}
                >
                  {verifyResult.ok ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  )}
                  <span>{verifyResult.message}</span>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <Button
                  variant="primary"
                  loading={checking}
                  onClick={() => void handleRecheck()}
                >
                  {!checking && <RefreshCw className="w-4 h-4 shrink-0" aria-hidden="true" />}
                  <span>{checking ? 'Checking...' : 'Recheck Connection'}</span>
                </Button>
                <Button
                  variant="secondary"
                  loading={verifyingModel}
                  onClick={() => void handleVerifyModel()}
                >
                  {!verifyingModel && <Zap className="w-4 h-4 shrink-0" aria-hidden="true" />}
                  <span>{verifyingModel ? 'Testing...' : `Test ${activeModelMeta.shortLabel}`}</span>
                </Button>
                {latencyMs !== null && (
                  <span className="text-label-sm text-on-surface-muted tabular-nums">
                    Health latency: {latencyMs} ms
                  </span>
                )}
              </div>
            </div>
          </article>

          {/* D. Workspace Preferences */}
          <article className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-4">
            <header className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-headline-md text-on-surface">Workspace Preferences</h2>
                <p className="text-body-md text-on-surface-muted">
                  Appearance and notification settings
                </p>
              </div>
              <Badge tone={user ? 'success' : 'neutral'}>
                {user ? 'Synced to account' : 'Saved locally'}
              </Badge>
            </header>

            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-surface-secondary border border-border">
                <div>
                  <div className="text-label-lg text-on-surface">Theme Mode</div>
                  <div className="text-body-md text-on-surface-muted mt-0.5">
                    Enterprise Dark is recommended for extended analysis
                  </div>
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-background border border-border">
                  <button
                    type="button"
                    aria-pressed={settings.theme === 'dark'}
                    onClick={() => updateSettings({ theme: 'dark' })}
                    className={`px-3 py-1.5 rounded text-label-md transition-colors cursor-pointer ${
                      settings.theme === 'dark'
                        ? 'bg-primary-container text-on-primary-container border border-indigo/30'
                        : 'text-on-surface-muted hover:text-on-surface border border-transparent'
                    }`}
                  >
                    Dark
                  </button>
                  <button
                    type="button"
                    aria-pressed={settings.theme === 'light'}
                    onClick={() => updateSettings({ theme: 'light' })}
                    className={`px-3 py-1.5 rounded text-label-md transition-colors cursor-pointer ${
                      settings.theme === 'light'
                        ? 'bg-primary-container text-on-primary-container border border-indigo/30'
                        : 'text-on-surface-muted hover:text-on-surface border border-transparent'
                    }`}
                  >
                    Light
                  </button>
                </div>
              </div>

              <label className="flex items-center justify-between gap-4 p-4 rounded-lg bg-surface-secondary border border-border cursor-pointer">
                <div>
                  <div className="text-label-lg text-on-surface">Analysis Completion Alerts</div>
                  <div className="text-body-md text-on-surface-muted mt-0.5">
                    Add a workspace notification when multi-step Gemini queries finish
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.completionAlerts}
                  onChange={(e) => updateSettings({ completionAlerts: e.target.checked })}
                  className="w-5 h-5 rounded border-border text-primary focus:ring-indigo accent-primary cursor-pointer shrink-0"
                />
              </label>
            </div>
          </article>
        </div>

        {/* Right Column: Account, Application Info, Backend Health */}
        <div className="lg:col-span-5 flex flex-col gap-5">
          {/* Account & Sync */}
          <article className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-4">
            <header className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-secondary-container text-on-secondary-container border border-secondary/30 flex items-center justify-center shrink-0">
                <UserCheck className="w-5 h-5" aria-hidden="true" />
              </div>
              <div className="min-w-0">
                <h2 className="text-headline-md text-on-surface">Workspace Account</h2>
                <p className="text-label-md text-on-surface-muted truncate">
                  {user
                    ? `Signed in as ${user.email}`
                    : 'Sign in to save datasets, history, and reports across devices'}
                </p>
              </div>
            </header>
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-border">
              <div className="min-w-0">
                <p className="text-title-md text-on-surface truncate">
                  {user ? user.displayName : 'Guest Session'}
                </p>
                <p className="text-label-sm text-on-surface-muted">
                  {user
                    ? 'Changes save automatically to your account.'
                    : 'Currently saving locally in this browser.'}
                </p>
              </div>
              {user ? (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void signOutUser()}
                  className="text-on-error-container hover:border-error/50"
                >
                  <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                  Sign out
                </Button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setRoute('signup')}
                  >
                    Create Account
                  </Button>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={authLoading}
                    onClick={() => setRoute('signin')}
                  >
                    {!authLoading && <LogIn className="w-3.5 h-3.5" aria-hidden="true" />}
                    Sign in
                  </Button>
                </div>
              )}
            </div>
          </article>

          {/* B. Application Information */}
          <article className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-3">
            <header className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-headline-md text-on-surface">Application Information</h2>
                <p className="text-body-md text-on-surface-muted">
                  Runtime environment and model metadata
                </p>
              </div>
              <Sparkles className="w-5 h-5 text-indigo shrink-0" aria-hidden="true" />
            </header>
            <dl className="divide-y divide-border">
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted shrink-0">API Base URL</dt>
                <dd className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-mono-md text-on-surface truncate max-w-[190px]">
                    {health.apiBaseUrl}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    aria-label="Copy API Base URL"
                    className="p-1 rounded text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary cursor-pointer shrink-0"
                  >
                    {copiedUrl ? (
                      <Check className="w-3.5 h-3.5 text-on-success-container" aria-hidden="true" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                  </button>
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted">Active Model</dt>
                <dd className="font-mono text-mono-md text-on-secondary-container">{activeModelId}</dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted">Version</dt>
                <dd className="font-mono text-mono-md text-on-surface">v{health.version}</dd>
              </div>
              <div className="py-3 flex flex-col gap-1">
                <dt className="text-label-md text-on-surface-muted">External FastAPI Compatibility</dt>
                <dd className="text-label-sm text-on-surface-muted leading-relaxed">
                  Set <span className="font-mono text-on-surface">VITE_API_BASE_URL</span> in your
                  build environment to connect an independently deployed Python/FastAPI service.
                </dd>
              </div>
            </dl>
          </article>

          {/* C. Backend Health */}
          <article className="bg-surface border border-border rounded-lg p-5 lg:p-6 flex flex-col gap-3">
            <header className="flex items-center justify-between gap-2">
              <h2 className="text-headline-md text-on-surface">Backend Health</h2>
              <Badge tone={statusTone.badgeTone}>{statusTone.badge}</Badge>
            </header>
            <dl className="divide-y divide-border">
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted">API Connection Status</dt>
                <dd className={`text-label-md font-medium ${statusTone.healthColor}`}>
                  {statusTone.healthText}
                </dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted">Runtime Status</dt>
                <dd className="text-label-md text-on-surface text-right">{health.runtime}</dd>
              </div>
              <div className="py-3 flex items-center justify-between gap-3">
                <dt className="text-label-md text-on-surface-muted">Last Checked</dt>
                <dd className="text-body-md text-on-surface-muted tabular-nums">
                  {health.lastChecked}
                </dd>
              </div>
              {latencyMs !== null && (
                <div className="py-3 flex items-center justify-between gap-3">
                  <dt className="text-label-md text-on-surface-muted">Health Check Latency</dt>
                  <dd className="text-body-md text-on-surface-muted tabular-nums">{latencyMs} ms</dd>
                </div>
              )}
            </dl>
          </article>
        </div>
      </div>
    </div>
  );
}
