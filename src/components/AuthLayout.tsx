import type { ReactNode } from 'react';
import { ArrowLeft, BarChart3, Check, Moon, Sun } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';

export function AuthLayout({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
}) {
  const { setRoute, settings, updateSettings, toast } = useWorkspace();

  return (
    <div className="min-h-screen bg-background text-on-background flex flex-col">
      {/* Top Bar */}
      <header className="h-16 px-4 sm:px-6 border-b border-border bg-sidebar flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setRoute('overview')}
          className="inline-flex items-center gap-2.5 text-left cursor-pointer group"
        >
          <div className="w-9 h-9 rounded-lg bg-primary text-on-primary flex items-center justify-center border border-indigo/40 shrink-0">
            <BarChart3 className="w-5 h-5" aria-hidden="true" />
          </div>
          <div>
            <div className="text-[15px] font-semibold text-on-sidebar leading-tight">DataPilot AI</div>
            <div className="text-[11px] font-medium text-on-surface-muted leading-tight">
              Conversational BI Workspace
            </div>
          </div>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' })}
            aria-label={settings.theme === 'dark' ? 'Switch to Light theme' : 'Switch to Dark theme'}
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg bg-surface-secondary border border-border text-on-surface-muted hover:text-on-surface hover:border-indigo/60 transition-colors cursor-pointer"
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-4 h-4" aria-hidden="true" />
            ) : (
              <Moon className="w-4 h-4" aria-hidden="true" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setRoute('overview')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-surface-secondary border border-border text-label-md text-on-surface hover:border-indigo/60 transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Back to Workspace</span>
          </button>
        </div>
      </header>

      {/* Centered Card */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-md bg-surface border border-border rounded-xl p-6 sm:p-7 shadow-xl flex flex-col gap-5">
          <div>
            <h1 className="text-headline-lg text-on-surface tracking-tight">{title}</h1>
            <p className="text-body-md text-on-surface-muted mt-1">{subtitle}</p>
          </div>

          {children}
        </div>
      </main>

      {toast && (
        <div
          role="status"
          className="fixed bottom-5 right-5 z-50 inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-surface border border-indigo/40 text-on-surface text-sm font-medium shadow-xl"
        >
          <Check className="w-4 h-4 text-on-success-container shrink-0" aria-hidden="true" />
          <span>{toast}</span>
        </div>
      )}
    </div>
  );
}
