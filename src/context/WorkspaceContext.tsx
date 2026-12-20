import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  INITIAL_CONVERSATION,
  INITIAL_HISTORY,
  INITIAL_NOTIFICATIONS,
  INITIAL_REPORTS,
  SAMPLE_DATASETS,
} from '../data/seedData';
import {
  apiFetch,
  getCustomSessionToken,
  getResolvedApiDisplayUrl,
  setCustomSessionToken,
} from '../lib/apiClient';
import { formatTimestamp } from '../lib/dataEngine';
import { auth, logOut, signInWithGoogle } from '../lib/firebase';
import type {
  AnalysisHistoryItem,
  AuthUser,
  BackendHealth,
  ConversationMessage,
  DatasetRecord,
  NavRoute,
  ReportRecord,
  WorkspaceNotification,
  WorkspaceSettings,
} from '../types';

const STORAGE_KEYS = {
  history: 'datapilot_history_v1',
  reports: 'datapilot_reports_v1',
  settings: 'datapilot_settings_v1',
  datasets: 'datapilot_custom_datasets_v1',
};

const VALID_ROUTES: NavRoute[] = [
  'overview',
  'data-workspace',
  'ai-analyst',
  'visualizations',
  'reports',
  'analysis-history',
  'settings',
  'signin',
  'signup',
  'forgot-password',
];

function readRouteFromHash(): NavRoute {
  if (typeof window === 'undefined') return 'overview';
  const cleaned = window.location.hash.replace(/^#\/?/, '').trim() as NavRoute;
  return VALID_ROUTES.includes(cleaned) ? cleaned : 'overview';
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface WorkspaceContextValue {
  route: NavRoute;
  setRoute: (route: NavRoute) => void;
  globalSearch: string;
  setGlobalSearch: (q: string) => void;

  user: AuthUser | null;
  authLoading: boolean;
  authPrefillIdentifier: string;
  setAuthPrefillIdentifier: (val: string) => void;
  signIn: () => Promise<void>;
  signInWithCredentials: (
    identifier: string,
    password: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  signOutUser: () => Promise<void>;

  datasets: DatasetRecord[];
  activeDatasetId: string;
  activeDataset: DatasetRecord;
  setActiveDatasetId: (id: string) => void;
  addUploadedDataset: (dataset: DatasetRecord) => void;
  deleteDataset: (id: string) => void;

  conversation: ConversationMessage[];
  setConversation: (msgs: ConversationMessage[]) => void;
  appendMessages: (msgs: ConversationMessage[]) => void;
  startNewConversation: () => void;
  restoreSampleConversation: () => void;
  openHistoryInAnalyst: (item: AnalysisHistoryItem) => void;

  history: AnalysisHistoryItem[];
  addHistoryItem: (item: AnalysisHistoryItem) => void;
  deleteHistoryItem: (id: string) => void;
  clearHistory: () => void;

  reports: ReportRecord[];
  addReport: (report: ReportRecord) => void;
  deleteReport: (id: string) => void;

  notifications: WorkspaceNotification[];
  markAllNotificationsRead: () => void;

  settings: WorkspaceSettings;
  updateSettings: (patch: Partial<WorkspaceSettings>) => void;

  health: BackendHealth;
  recheckHealth: () => Promise<BackendHealth>;

  workspaceLoading: boolean;
  refreshWorkspace: () => Promise<void>;

  toast: string | null;
  showToast: (msg: string) => void;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [route, setRouteState] = useState<NavRoute>(() => readRouteFromHash());
  const [globalSearch, setGlobalSearch] = useState('');

  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authPrefillIdentifier, setAuthPrefillIdentifier] = useState('');

  const [customDatasets, setCustomDatasets] = useState<DatasetRecord[]>(() =>
    readJson<DatasetRecord[]>(STORAGE_KEYS.datasets, []),
  );
  const datasets = useMemo(() => [...SAMPLE_DATASETS, ...customDatasets], [customDatasets]);
  const [activeDatasetId, setActiveDatasetId] = useState<string>(SAMPLE_DATASETS[0].id);

  const activeDataset = useMemo(
    () => datasets.find((d) => d.id === activeDatasetId) ?? datasets[0],
    [datasets, activeDatasetId],
  );

  const [conversation, setConversation] = useState<ConversationMessage[]>([]);
  const [history, setHistory] = useState<AnalysisHistoryItem[]>(() =>
    readJson<AnalysisHistoryItem[]>(STORAGE_KEYS.history, INITIAL_HISTORY),
  );
  const [reports, setReports] = useState<ReportRecord[]>(() =>
    readJson<ReportRecord[]>(STORAGE_KEYS.reports, INITIAL_REPORTS),
  );
  const [notifications, setNotifications] = useState<WorkspaceNotification[]>(INITIAL_NOTIFICATIONS);
  const [settings, setSettings] = useState<WorkspaceSettings>(() =>
    readJson<WorkspaceSettings>(STORAGE_KEYS.settings, {
      theme: 'dark',
      completionAlerts: true,
      selectedModel: 'gemini-helium',
    }),
  );
  const [toast, setToast] = useState<string | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);

  const [health, setHealth] = useState<BackendHealth>(() => ({
    status: 'operational',
    httpStatus: 200,
    geminiConfigured: false,
    model: 'gemini-helium',
    runtime: 'Express + Gemini Interactions API',
    version: '2.0.0',
    lastChecked: formatTimestamp(new Date()),
    apiBaseUrl: getResolvedApiDisplayUrl(),
  }));

  const setRoute = useCallback((nextRoute: NavRoute) => {
    setRouteState(nextRoute);
    if (typeof window !== 'undefined') {
      const targetHash = `#/${nextRoute}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      setRouteState(readRouteFromHash());
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  // Sync dark/light class on <html>
  useEffect(() => {
    const html = document.documentElement;
    if (settings.theme === 'dark') {
      html.classList.add('dark');
    } else {
      html.classList.remove('dark');
    }
    try {
      localStorage.setItem(STORAGE_KEYS.settings, JSON.stringify(settings));
    } catch {
      // ignore storage errors
    }
  }, [settings]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(history));
    } catch {
      // ignore
    }
  }, [history]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.reports, JSON.stringify(reports));
    } catch {
      // ignore
    }
  }, [reports]);

  useEffect(() => {
    try {
      const bounded = customDatasets.filter((d) => d.rows.length <= 2000).slice(0, 5);
      localStorage.setItem(STORAGE_KEYS.datasets, JSON.stringify(bounded));
    } catch {
      // ignore quota exceeded
    }
  }, [customDatasets]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 2800);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const loadSignedInWorkspace = useCallback(async () => {
    setWorkspaceLoading(true);
    try {
      const [meRes, dsRes, histRes, repRes] = await Promise.all([
        apiFetch('/api/me'),
        apiFetch('/api/datasets'),
        apiFetch('/api/history'),
        apiFetch('/api/reports'),
      ]);

      if (meRes.ok) {
        const meData = (await meRes.json()) as {
          preferences?: { theme?: 'dark' | 'light'; completionAlerts?: boolean };
        };
        if (meData.preferences) {
          setSettings((prev) => ({
            ...prev,
            theme: meData.preferences?.theme === 'light' ? 'light' : 'dark',
            completionAlerts:
              typeof meData.preferences?.completionAlerts === 'boolean'
                ? meData.preferences.completionAlerts
                : prev.completionAlerts,
          }));
        }
      }
      if (dsRes.ok) {
        const dsData = (await dsRes.json()) as { datasets?: DatasetRecord[] };
        if (Array.isArray(dsData.datasets)) {
          setCustomDatasets(dsData.datasets);
        }
      }
      if (histRes.ok) {
        const histData = (await histRes.json()) as { history?: AnalysisHistoryItem[] };
        if (Array.isArray(histData.history) && histData.history.length > 0) {
          setHistory(histData.history);
        }
      }
      if (repRes.ok) {
        const repData = (await repRes.json()) as { reports?: ReportRecord[] };
        if (Array.isArray(repData.reports) && repData.reports.length > 0) {
          setReports(repData.reports);
        }
      }
    } catch {
      // Keep local fallback seamlessly if workspace sync fails temporarily
    } finally {
      setWorkspaceLoading(false);
    }
  }, []);

  // Firebase Auth listener + load persisted workspace records when signed in
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      if (!fbUser) {
        if (!getCustomSessionToken()) {
          setUser(null);
        }
        setAuthLoading(false);
        return;
      }

      setCustomSessionToken(null);
      const authUser: AuthUser = {
        uid: fbUser.uid,
        email: fbUser.email ?? '',
        displayName: fbUser.displayName ?? fbUser.email?.split('@')[0] ?? 'Analyst',
        photoURL: fbUser.photoURL ?? undefined,
      };
      setUser(authUser);
      setAuthLoading(false);
      await loadSignedInWorkspace();
    });

    return () => unsubscribe();
  }, [loadSignedInWorkspace]);

  const signIn = useCallback(async () => {
    try {
      await signInWithGoogle();
      setRoute('overview');
      showToast('Signed in to DataPilot AI');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user') return;
      showToast('Could not complete Google sign-in. Please retry.');
    }
  }, [setRoute, showToast]);

  const signInWithCredentials = useCallback(
    async (identifier: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await apiFetch(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({ identifier, password }),
          },
          false,
        );
        let data: { ok?: boolean; token?: string; user?: AuthUser; error?: string } = {};
        try {
          data = (await res.json()) as typeof data;
        } catch {
          data = {};
        }

        if (!res.ok || !data.token || !data.user) {
          return {
            ok: false,
            error: data.error || 'Invalid username/email or password.',
          };
        }

        setCustomSessionToken(data.token);
        setUser(data.user);
        setAuthPrefillIdentifier('');
        setRoute('overview');
        showToast(`Welcome back, ${data.user.displayName || data.user.username || data.user.email}`);
        await loadSignedInWorkspace();
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error while signing in. Please try again.' };
      }
    },
    [loadSignedInWorkspace, setRoute, showToast],
  );

  const signOutUser = useCallback(async () => {
    try {
      setCustomSessionToken(null);
      if (auth.currentUser) {
        await logOut();
      }
      setUser(null);
      showToast('Signed out');
    } catch {
      showToast('Could not sign out right now.');
    }
  }, [showToast]);

  const recheckHealth = useCallback(async (): Promise<BackendHealth> => {
    const apiBaseUrl = getResolvedApiDisplayUrl();
    try {
      const res = await apiFetch('/api/health', { cache: 'no-store' }, false);
      const data = (await res.json()) as {
        status?: string;
        httpStatus?: number;
        geminiConfigured?: boolean;
        openaiConfigured?: boolean;
        model?: string;
        models?: BackendHealth['models'];
        runtime?: string;
        version?: string;
      };
      const anyAiConfigured = Boolean(data.geminiConfigured || data.openaiConfigured);
      const next: BackendHealth = {
        status: res.ok && anyAiConfigured ? 'operational' : res.ok ? 'degraded' : 'offline',
        httpStatus: res.status,
        geminiConfigured: Boolean(data.geminiConfigured),
        openaiConfigured: Boolean(data.openaiConfigured),
        model: data.model || 'gemini-helium',
        models: Array.isArray(data.models) ? data.models : undefined,
        runtime: data.runtime || 'Express + Gemini & OpenAI Server API',
        version: data.version || '2.0.0',
        lastChecked: formatTimestamp(new Date()),
        apiBaseUrl,
      };
      setHealth(next);
      return next;
    } catch {
      const offline: BackendHealth = {
        status: 'offline',
        httpStatus: 0,
        geminiConfigured: false,
        openaiConfigured: false,
        model: 'gemini-helium',
        runtime: 'Express + Gemini & OpenAI Server API',
        version: '2.0.0',
        lastChecked: formatTimestamp(new Date()),
        apiBaseUrl,
      };
      setHealth(offline);
      return offline;
    }
  }, []);

  useEffect(() => {
    void recheckHealth();
  }, [recheckHealth]);

  const refreshWorkspace = useCallback(async () => {
    await recheckHealth();
    if (user) {
      await loadSignedInWorkspace();
    }
    showToast('Workspace data refreshed');
  }, [loadSignedInWorkspace, recheckHealth, showToast, user]);

  const addUploadedDataset = useCallback(
    (dataset: DatasetRecord) => {
      setCustomDatasets((prev) => [dataset, ...prev]);
      setActiveDatasetId(dataset.id);
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          title: `Uploaded ${dataset.name}`,
          detail: `${dataset.displayRowCount.toLocaleString()} rows × ${dataset.columns.length} columns ready.`,
          time: 'Just now',
          read: false,
        },
        ...prev,
      ]);
      showToast(`Loaded ${dataset.name} (${dataset.displayRowCount.toLocaleString()} rows)`);

      if (user) {
        void apiFetch('/api/datasets', {
          method: 'POST',
          body: JSON.stringify({
            ...dataset,
            rows: dataset.rows.slice(0, 2000),
          }),
        })
          .then((res) => {
            if (!res.ok) {
              showToast('Dataset loaded locally; could not save to account.');
            }
          })
          .catch(() => {
            showToast('Dataset loaded locally; could not reach server to save.');
          });
      }
    },
    [showToast, user],
  );

  const deleteDataset = useCallback(
    (id: string) => {
      setCustomDatasets((prev) => prev.filter((d) => d.id !== id));
      if (activeDatasetId === id) {
        setActiveDatasetId(SAMPLE_DATASETS[0].id);
      }
      showToast('Dataset removed');
      if (user) {
        void apiFetch(`/api/datasets/${encodeURIComponent(id)}`, { method: 'DELETE' })
          .then((res) => {
            if (!res.ok && res.status !== 404) {
              showToast('Could not remove dataset from account.');
            }
          })
          .catch(() => {
            showToast('Removed locally; server could not be reached.');
          });
      }
    },
    [activeDatasetId, showToast, user],
  );

  const appendMessages = useCallback((msgs: ConversationMessage[]) => {
    setConversation((prev) => [...prev, ...msgs]);
  }, []);

  const startNewConversation = useCallback(() => {
    setConversation([]);
  }, []);

  const restoreSampleConversation = useCallback(() => {
    setConversation(INITIAL_CONVERSATION);
  }, []);

  const openHistoryInAnalyst = useCallback(
    (item: AnalysisHistoryItem) => {
      const matchDs = datasets.find((d) => d.name === item.datasetName);
      if (matchDs) setActiveDatasetId(matchDs.id);
      setConversation(item.messages);
      setRoute('ai-analyst');
    },
    [datasets, setRoute],
  );

  const addHistoryItem = useCallback(
    (item: AnalysisHistoryItem) => {
      setHistory((prev) => [item, ...prev]);
      if (settings.completionAlerts) {
        setNotifications((prev) => [
          {
            id: `notif-${Date.now()}`,
            title: 'Analysis completed',
            detail: item.question,
            time: 'Just now',
            read: false,
          },
          ...prev,
        ]);
      }
      if (user) {
        void apiFetch('/api/history', {
          method: 'POST',
          body: JSON.stringify(item),
        }).catch(() => {});
      }
    },
    [settings.completionAlerts, user],
  );

  const deleteHistoryItem = useCallback(
    (id: string) => {
      setHistory((prev) => prev.filter((h) => h.id !== id));
      showToast('History entry deleted');
      if (user) {
        void apiFetch(`/api/history/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
      }
    },
    [showToast, user],
  );

  const clearHistory = useCallback(() => {
    setHistory([]);
    showToast('Analysis history cleared');
    if (user) {
      void apiFetch('/api/history', { method: 'DELETE' }).catch(() => {});
    }
  }, [showToast, user]);

  const addReport = useCallback(
    (report: ReportRecord) => {
      setReports((prev) => [report, ...prev]);
      setNotifications((prev) => [
        {
          id: `notif-${Date.now()}`,
          title: `${report.title} ready`,
          detail: `Generated for ${report.datasetName}`,
          time: 'Just now',
          read: false,
        },
        ...prev,
      ]);
      showToast(`Report "${report.title}" added`);
      if (user) {
        void apiFetch('/api/reports', {
          method: 'POST',
          body: JSON.stringify(report),
        }).catch(() => {});
      }
    },
    [showToast, user],
  );

  const deleteReport = useCallback(
    (id: string) => {
      setReports((prev) => prev.filter((r) => r.id !== id));
      showToast('Report removed');
      if (user) {
        void apiFetch(`/api/reports/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
      }
    },
    [showToast, user],
  );

  const markAllNotificationsRead = useCallback(() => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  }, []);

  const updateSettings = useCallback(
    (patch: Partial<WorkspaceSettings>) => {
      setSettings((prev) => {
        const next = { ...prev, ...patch };
        if (user && (patch.theme !== undefined || patch.completionAlerts !== undefined)) {
          void apiFetch('/api/preferences', {
            method: 'PUT',
            body: JSON.stringify({
              theme: next.theme,
              completionAlerts: next.completionAlerts,
            }),
          }).catch(() => {});
        }
        return next;
      });
      if (patch.theme) {
        showToast(`Switched to ${patch.theme === 'dark' ? 'Enterprise Dark' : 'Light'} theme`);
      } else if (patch.selectedModel) {
        showToast(`Active Gemini model set to ${patch.selectedModel}`);
      }
    },
    [showToast, user],
  );

  return (
    <WorkspaceContext.Provider
      value={{
        route,
        setRoute,
        globalSearch,
        setGlobalSearch,
        user,
        authLoading,
        authPrefillIdentifier,
        setAuthPrefillIdentifier,
        signIn,
        signInWithCredentials,
        signOutUser,
        datasets,
        activeDatasetId,
        activeDataset,
        setActiveDatasetId,
        addUploadedDataset,
        deleteDataset,
        conversation,
        setConversation,
        appendMessages,
        startNewConversation,
        restoreSampleConversation,
        openHistoryInAnalyst,
        history,
        addHistoryItem,
        deleteHistoryItem,
        clearHistory,
        reports,
        addReport,
        deleteReport,
        notifications,
        markAllNotificationsRead,
        settings,
        updateSettings,
        health,
        recheckHealth,
        workspaceLoading,
        refreshWorkspace,
        toast,
        showToast,
      }}
    >
      {children}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) throw new Error('useWorkspace must be used within WorkspaceProvider');
  return ctx;
}
