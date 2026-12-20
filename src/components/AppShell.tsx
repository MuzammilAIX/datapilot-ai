import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  Bell,
  Check,
  ChevronDown,
  Database,
  FileText,
  History,
  LayoutDashboard,
  LogIn,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart,
  Search,
  Settings,
  Sparkles,
  Sun,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import type { NavRoute } from '../types';

const NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'data-workspace', label: 'Data Workspace', icon: Database },
  { id: 'ai-analyst', label: 'AI Analyst', icon: Sparkles },
  { id: 'visualizations', label: 'Visualizations', icon: PieChart },
  { id: 'reports', label: 'Reports', icon: FileText },
  { id: 'analysis-history', label: 'Analysis History', icon: History },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const ROUTE_LABELS: Record<NavRoute, string> = {
  overview: 'Overview',
  'data-workspace': 'Data Workspace',
  'ai-analyst': 'AI Analyst',
  visualizations: 'Visualizations',
  reports: 'Reports',
  'analysis-history': 'Analysis History',
  settings: 'Settings',
  signin: 'Sign In',
  signup: 'Create Account',
  'forgot-password': 'Reset Password',
};

export function AppShell({ children }: { children: ReactNode }) {
  const {
    route,
    setRoute,
    globalSearch,
    setGlobalSearch,
    user,
    authLoading,
    signOutUser,
    health,
    notifications,
    markAllNotificationsRead,
    settings,
    updateSettings,
    toast,
  } = useWorkspace();

  const userInitial = user?.displayName?.[0]?.toUpperCase() || user?.email?.[0]?.toUpperCase() || 'G';
  const userName = user ? user.displayName : 'Guest Workspace';
  const userSubtitle = user ? user.email : 'Sign in to save';

  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('datapilot_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const notifRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    try {
      localStorage.setItem('datapilot_sidebar_collapsed', String(collapsed));
    } catch {
      // ignore storage errors
    }
  }, [collapsed]);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotifOpen(false);
      }
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    }
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMobileOpen(false);
        setNotifOpen(false);
        setProfileOpen(false);
        return;
      }
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (e.key === '/' && !isTyping && !e.metaKey && !e.ctrlKey && !e.altKey) {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const handleNav = (id: NavRoute) => {
    setRoute(id);
    setMobileOpen(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && globalSearch.trim()) {
      const q = globalSearch.toLowerCase();
      if (q.includes('report')) setRoute('reports');
      else if (q.includes('chart') || q.includes('visual')) setRoute('visualizations');
      else if (q.includes('setting') || q.includes('theme')) setRoute('settings');
      else if (q.includes('history')) setRoute('analysis-history');
      else if (q.includes('csv') || q.includes('xlsx') || q.includes('data')) setRoute('data-workspace');
      else setRoute('analysis-history');
    }
  };

  const connectedProviderLabel =
    health.geminiConfigured && health.openaiConfigured
      ? 'AI Connected'
      : health.openaiConfigured
        ? 'OpenAI Connected'
        : 'Gemini Connected';

  const statusConfig =
    health.status === 'operational'
      ? {
          container: 'bg-success-container text-on-success-container border-success/30',
          dot: 'bg-success',
          label: connectedProviderLabel,
        }
      : health.status === 'degraded'
        ? {
            container: 'bg-warning-container text-on-warning-container border-warning/30',
            dot: 'bg-warning',
            label: 'Key Required',
          }
        : {
            container: 'bg-error-container text-on-error-container border-error/30',
            dot: 'bg-error',
            label: 'Offline',
          };

  return (
    <div className="min-h-screen flex bg-background text-on-background">
      {/* Mobile Backdrop */}
      {mobileOpen && (
        <div
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 bg-background/80 backdrop-blur-[2px] z-40 lg:hidden"
          aria-hidden="true"
        />
      )}

      {/* Shared Left Sidebar */}
      <aside
        id="app-sidebar"
        aria-label="Sidebar navigation"
        className={`fixed lg:sticky top-0 inset-y-0 left-0 z-50 h-screen bg-sidebar border-r border-border flex flex-col justify-between shrink-0 transition-[transform,width] duration-200 ${
          collapsed ? 'lg:w-20' : 'lg:w-64'
        } w-64 ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex flex-col gap-5 p-4 overflow-y-auto">
          {/* Brand Header */}
          <div className={`flex items-center ${collapsed ? 'lg:justify-center' : 'justify-between'} gap-2 px-1`}>
            <button
              type="button"
              onClick={() => handleNav('overview')}
              className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
            >
              <div className="w-9 h-9 rounded-lg bg-primary text-on-primary flex items-center justify-center shrink-0 border border-indigo/40">
                <BarChart3 className="w-5 h-5" aria-hidden="true" />
              </div>
              {!collapsed && (
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-on-sidebar leading-tight whitespace-nowrap truncate">
                    DataPilot AI
                  </div>
                  <div className="text-[11px] font-medium text-on-surface-muted leading-tight whitespace-nowrap truncate">
                    Conversational BI Workspace
                  </div>
                </div>
              )}
            </button>

            {!collapsed && (
              <button
                type="button"
                onClick={() => setCollapsed(true)}
                aria-label="Collapse sidebar"
                className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors shrink-0 cursor-pointer"
              >
                <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setMobileOpen(false)}
              aria-label="Close navigation"
              className="lg:hidden inline-flex items-center justify-center w-8 h-8 rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {collapsed && (
            <button
              type="button"
              onClick={() => setCollapsed(false)}
              aria-label="Expand sidebar"
              className="hidden lg:inline-flex items-center justify-center w-9 h-9 mx-auto rounded-lg text-on-surface-muted hover:text-on-surface hover:bg-surface-secondary transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {/* Mobile Drawer Search */}
          <div className="relative md:hidden">
            <Search
              className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={globalSearch}
              onChange={(e) => setGlobalSearch(e.target.value)}
              onKeyDown={(e) => {
                handleSearchKeyDown(e);
                if (e.key === 'Enter' && globalSearch.trim()) setMobileOpen(false);
              }}
              aria-label="Search workspace"
              placeholder="Search datasets, insights..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-surface-secondary border border-border text-on-surface text-sm placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none"
            />
          </div>

          {/* Navigation Links */}
          <nav aria-label="Primary navigation" className="flex flex-col gap-1">
            {NAV_ITEMS.map(({ id, label, icon: Icon }) => {
              const active = route === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleNav(id)}
                  aria-current={active ? 'page' : undefined}
                  title={collapsed ? label : undefined}
                  className={`flex items-center ${collapsed ? 'lg:justify-center lg:px-0' : ''} gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap cursor-pointer border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo ${
                    active
                      ? 'bg-primary-container text-on-primary-container border-indigo/40'
                      : 'text-on-surface-muted border-transparent hover:text-on-surface hover:bg-surface-secondary'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span className={collapsed ? 'lg:hidden' : ''}>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        {/* User Account Footer */}
        <div className="p-4 border-t border-border">
          {user ? (
            <button
              type="button"
              onClick={() => handleNav('settings')}
              className={`w-full flex items-center ${collapsed ? 'lg:justify-center' : ''} gap-3 text-left rounded-lg p-1 hover:bg-surface-secondary transition-colors cursor-pointer`}
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName}
                  className="w-9 h-9 rounded-full object-cover shrink-0 border border-border"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-9 h-9 rounded-full bg-primary text-on-primary flex items-center justify-center shrink-0 text-sm font-semibold">
                  {userInitial}
                </div>
              )}
              {!collapsed && (
                <div className="min-w-0">
                  <div className="text-sm font-medium text-on-sidebar leading-tight truncate">
                    {userName}
                  </div>
                  <div className="text-xs text-on-surface-muted leading-tight truncate">
                    {userSubtitle}
                  </div>
                </div>
              )}
            </button>
          ) : (
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => handleNav('signin')}
                disabled={authLoading}
                className={`w-full flex items-center ${collapsed ? 'lg:justify-center' : 'justify-center'} gap-2 px-3 py-2 rounded-lg bg-primary text-on-primary border border-indigo/40 hover:bg-indigo text-sm font-medium transition-colors cursor-pointer disabled:opacity-60`}
              >
                <LogIn className="w-4 h-4 shrink-0" aria-hidden="true" />
                {!collapsed && <span className="truncate">Sign In</span>}
              </button>
              {!collapsed && (
                <button
                  type="button"
                  onClick={() => handleNav('signup')}
                  className="w-full text-center text-xs font-medium text-on-surface-muted hover:text-on-surface transition-colors cursor-pointer py-0.5"
                >
                  New here? Create an account
                </button>
              )}
            </div>
          )}
        </div>
      </aside>

      {/* Main Workspace Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        {/* Shared Top Header */}
        <header className="h-16 bg-sidebar border-b border-border px-4 lg:px-6 flex items-center justify-between gap-3 sticky top-0 z-30 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation"
              aria-controls="app-sidebar"
              aria-expanded={mobileOpen}
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg bg-surface-secondary border border-border text-on-surface shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-label-md text-on-surface-muted hidden sm:inline whitespace-nowrap">
                Workspace
              </span>
              <span className="text-on-surface-muted hidden sm:inline">/</span>
              <span className="text-title-md text-on-surface truncate">
                {ROUTE_LABELS[route]}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Global Search */}
            <div className="relative hidden md:block w-64">
              <Search
                className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                ref={searchInputRef}
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                onKeyDown={handleSearchKeyDown}
                aria-label="Search workspace"
                placeholder="Search datasets, insights..."
                className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-surface-secondary border border-border text-on-surface text-body-md placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none"
              />
            </div>

            {/* Gemini Connection Status */}
            <button
              type="button"
              onClick={() => setRoute('settings')}
              role="status"
              className={`inline-flex items-center gap-2 px-2.5 sm:px-3 py-1 rounded-full border text-label-sm whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo ${statusConfig.container}`}
            >
              <span className={`w-2 h-2 rounded-full shrink-0 ${statusConfig.dot}`} aria-hidden="true" />
              <span className="hidden sm:inline">{statusConfig.label}</span>
              <span className="sm:hidden">{health.status === 'operational' ? 'Connected' : statusConfig.label}</span>
            </button>

            {/* Notifications Dropdown */}
            <div ref={notifRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifOpen((prev) => !prev);
                  setProfileOpen(false);
                }}
                aria-label="Notifications"
                aria-expanded={notifOpen}
                aria-haspopup="menu"
                className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg bg-surface-secondary text-on-surface-muted border border-border hover:text-on-surface hover:border-indigo/60 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
              >
                <Bell className="w-4 h-4" aria-hidden="true" />
                {unreadCount > 0 && (
                  <span className="absolute top-2 right-2 w-2 h-2 rounded-full bg-indigo" aria-hidden="true" />
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 bg-surface border border-border rounded-xl shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-border flex items-center justify-between">
                    <span className="text-sm font-semibold text-on-surface">Notifications</span>
                    {unreadCount > 0 && (
                      <button
                        type="button"
                        onClick={markAllNotificationsRead}
                        className="text-xs font-medium text-on-primary-container hover:underline cursor-pointer"
                      >
                        Mark all read
                      </button>
                    )}
                  </div>
                  <ul className="divide-y divide-border max-h-72 overflow-y-auto">
                    {notifications.map((n) => (
                      <li key={n.id} className="px-4 py-3 hover:bg-surface-secondary/50">
                        <div className="flex items-start justify-between gap-2">
                          <p className="text-sm font-medium text-on-surface leading-snug">{n.title}</p>
                          <span className="text-[11px] text-on-surface-muted whitespace-nowrap shrink-0">
                            {n.time}
                          </span>
                        </div>
                        <p className="text-xs text-on-surface-muted mt-0.5 leading-relaxed">{n.detail}</p>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Profile Dropdown */}
            <div ref={profileRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileOpen((prev) => !prev);
                  setNotifOpen(false);
                }}
                aria-label="User profile menu"
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                className="inline-flex items-center gap-2 p-1 sm:pl-1.5 sm:pr-2.5 sm:py-1 rounded-lg bg-surface-secondary border border-border hover:border-indigo/60 transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo"
              >
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={user.displayName}
                    className="w-7 h-7 rounded-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <span className="w-7 h-7 rounded-full bg-primary text-on-primary flex items-center justify-center text-xs font-semibold">
                    {userInitial}
                  </span>
                )}
                <ChevronDown className="w-3.5 h-3.5 text-on-surface-muted hidden sm:inline" aria-hidden="true" />
              </button>

              {profileOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-surface border border-border rounded-xl shadow-xl overflow-hidden z-50">
                  <div className="px-4 py-3 border-b border-border">
                    <p className="text-sm font-semibold text-on-surface truncate">{userName}</p>
                    <p className="text-xs text-on-surface-muted truncate">{userSubtitle}</p>
                  </div>
                  <div className="p-1.5 flex flex-col gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        updateSettings({ theme: settings.theme === 'dark' ? 'light' : 'dark' });
                        setProfileOpen(false);
                      }}
                      className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm text-on-surface hover:bg-surface-secondary transition-colors cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        {settings.theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                        {settings.theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRoute('data-workspace');
                        setProfileOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-on-surface hover:bg-surface-secondary transition-colors cursor-pointer"
                    >
                      <Database className="w-4 h-4" />
                      Manage Datasets
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRoute('settings');
                        setProfileOpen(false);
                      }}
                      className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-on-surface hover:bg-surface-secondary transition-colors cursor-pointer"
                    >
                      <Settings className="w-4 h-4" />
                      Workspace Settings
                    </button>
                    <div className="my-1 border-t border-border" />
                    {user ? (
                      <button
                        type="button"
                        onClick={() => {
                          setProfileOpen(false);
                          void signOutUser();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-on-error-container hover:bg-error-container transition-colors cursor-pointer"
                      >
                        <LogOut className="w-4 h-4" />
                        Sign out
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            setRoute('signin');
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-on-primary-container hover:bg-primary-container transition-colors cursor-pointer"
                        >
                          <LogIn className="w-4 h-4" />
                          Sign In
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setProfileOpen(false);
                            setRoute('signup');
                          }}
                          className="w-full flex items-center gap-2 px-3 py-2 rounded-lg text-sm text-on-surface hover:bg-surface-secondary transition-colors cursor-pointer"
                        >
                          <LogIn className="w-4 h-4" />
                          Create Account
                        </button>
                      </>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Main Page Content */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto flex flex-col gap-6">
          {children}
        </main>
      </div>

      {/* Transient Toast */}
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
