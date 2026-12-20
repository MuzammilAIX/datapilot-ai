import { AppShell } from './components/AppShell';
import { WorkspaceProvider, useWorkspace } from './context/WorkspaceContext';
import { AIAnalystPage } from './pages/AIAnalystPage';
import { AnalysisHistoryPage } from './pages/AnalysisHistoryPage';
import { DataWorkspacePage } from './pages/DataWorkspacePage';
import { ForgotPasswordPage } from './pages/ForgotPasswordPage';
import { OverviewPage } from './pages/OverviewPage';
import { ReportsPage } from './pages/ReportsPage';
import { SettingsPage } from './pages/SettingsPage';
import { SignInPage } from './pages/SignInPage';
import { SignUpPage } from './pages/SignUpPage';
import { VisualizationsPage } from './pages/VisualizationsPage';

function ActiveRouteView() {
  const { route } = useWorkspace();

  if (route === 'signin') return <SignInPage />;
  if (route === 'signup') return <SignUpPage />;
  if (route === 'forgot-password') return <ForgotPasswordPage />;

  let pageContent;
  switch (route) {
    case 'overview':
      pageContent = <OverviewPage />;
      break;
    case 'data-workspace':
      pageContent = <DataWorkspacePage />;
      break;
    case 'ai-analyst':
      pageContent = <AIAnalystPage />;
      break;
    case 'visualizations':
      pageContent = <VisualizationsPage />;
      break;
    case 'reports':
      pageContent = <ReportsPage />;
      break;
    case 'analysis-history':
      pageContent = <AnalysisHistoryPage />;
      break;
    case 'settings':
      pageContent = <SettingsPage />;
      break;
    default:
      pageContent = <OverviewPage />;
      break;
  }

  return <AppShell>{pageContent}</AppShell>;
}

export default function App() {
  return (
    <WorkspaceProvider>
      <ActiveRouteView />
    </WorkspaceProvider>
  );
}
