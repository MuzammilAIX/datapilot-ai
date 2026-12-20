import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BarChart2,
  Download,
  Eye,
  History,
  Percent,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
  Users,
} from 'lucide-react';
import { Badge, Button, EmptyState, Input, Modal, Select } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { downloadTextFile } from '../lib/dataEngine';
import type { AnalysisHistoryItem } from '../types';

type DateFilter = 'all' | 'today' | '7d' | '30d';

export function AnalysisHistoryPage() {
  const {
    user,
    history,
    workspaceLoading,
    refreshWorkspace,
    deleteHistoryItem,
    clearHistory,
    openHistoryInAnalyst,
    setRoute,
    showToast,
  } = useWorkspace();

  const [searchQuery, setSearchQuery] = useState('');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [datasetFilter, setDatasetFilter] = useState('all');
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [previewItem, setPreviewItem] = useState<AnalysisHistoryItem | null>(null);

  useEffect(() => {
    if (!confirmOpen && !previewItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmOpen(false);
        setPreviewItem(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmOpen, previewItem]);

  const datasetNames = useMemo(
    () => Array.from(new Set(history.map((h) => h.datasetName))).sort(),
    [history],
  );

  const filteredHistory = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    return history.filter((item) => {
      if (statusFilter !== 'all' && item.status !== statusFilter) return false;
      if (datasetFilter !== 'all' && item.datasetName !== datasetFilter) return false;
      if (
        q &&
        !item.question.toLowerCase().includes(q) &&
        !item.datasetName.toLowerCase().includes(q) &&
        !item.summary.toLowerCase().includes(q)
      ) {
        return false;
      }
      if (dateFilter !== 'all') {
        const ts = Date.parse(item.dateIso);
        if (!Number.isNaN(ts)) {
          const diffDays = (now - ts) / (1000 * 60 * 60 * 24);
          if (dateFilter === 'today' && diffDays > 1.5) return false;
          if (dateFilter === '7d' && diffDays > 7) return false;
          if (dateFilter === '30d' && diffDays > 30) return false;
        }
      }
      return true;
    });
  }, [history, searchQuery, dateFilter, statusFilter, datasetFilter]);

  const handleExportHistory = () => {
    downloadTextFile(
      'datapilot-analysis-history.json',
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          count: filteredHistory.length,
          entries: filteredHistory,
        },
        null,
        2,
      ),
      'application/json',
    );
    showToast(`Exported ${filteredHistory.length} history record(s)`);
  };

  const renderStatusBadge = (item: AnalysisHistoryItem) => {
    const isSample = item.messages.some((m) => m.isSamplePreview);
    if (isSample) {
      return <Badge tone="warning">Sample</Badge>;
    }
    if (item.verification?.status === 'Verified') {
      return <Badge tone="success">Verified</Badge>;
    }
    if (item.verification?.status === 'Partial') {
      return <Badge tone="warning">Partial</Badge>;
    }
    return (
      <Badge tone={item.status === 'Completed' ? 'success' : 'primary'}>
        {item.status}
      </Badge>
    );
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-headline-lg text-on-surface tracking-tight">Analysis History</h1>
            <Badge tone="neutral" className="tabular-nums">
              {history.length} saved
            </Badge>
          </div>
          <p className="text-body-md text-on-surface-muted mt-1">
            {user
              ? 'Your previous analyses saved to your account.'
              : 'Saved locally in this browser. Sign in via Settings to keep records across devices.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            loading={workspaceLoading}
            onClick={() => void refreshWorkspace()}
            aria-label="Refresh history"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Refresh
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={filteredHistory.length === 0}
            onClick={handleExportHistory}
          >
            <Download className="w-3.5 h-3.5" aria-hidden="true" />
            Export JSON
          </Button>
          <Button
            variant="danger"
            disabled={history.length === 0}
            onClick={() => setConfirmOpen(true)}
          >
            <Trash2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            Clear All
          </Button>
        </div>
      </section>

      {/* Search & Filters */}
      <section className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search analysis questions, datasets, or summaries..."
            aria-label="Search analysis history"
            className="pl-9 bg-surface"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <Select
            aria-label="Filter by dataset"
            value={datasetFilter}
            onChange={(e) => setDatasetFilter(e.target.value)}
          >
            <option value="all">All Datasets</option>
            {datasetNames.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by date"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as DateFilter)}
          >
            <option value="all">All Dates</option>
            <option value="today">Today</option>
            <option value="7d">Last 7 Days</option>
            <option value="30d">Last 30 Days</option>
          </Select>
          <Select
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="Completed">Completed</option>
            <option value="Cached">Cached</option>
          </Select>
        </div>
      </section>

      {/* History Table or Empty State */}
      {history.length === 0 ? (
        <EmptyState
          icon={<History className="w-6 h-6" aria-hidden="true" />}
          title="Analysis history cleared"
          description="Your previous analytical queries have been removed. Start a new conversation in AI Analyst."
          action={
            <Button variant="primary" onClick={() => setRoute('ai-analyst')}>
              Ask AI Analyst
            </Button>
          }
        />
      ) : (
        <section className="bg-surface border border-border rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-surface-secondary border-b border-border">
                  <th scope="col" className="px-4 py-3 text-label-md text-on-surface-muted">
                    Analysis Question
                  </th>
                  <th scope="col" className="px-4 py-3 text-label-md text-on-surface-muted">
                    Dataset
                  </th>
                  <th scope="col" className="px-4 py-3 text-label-md text-on-surface-muted">
                    Date
                  </th>
                  <th scope="col" className="px-4 py-3 text-label-md text-on-surface-muted">
                    Status
                  </th>
                  <th scope="col" className="px-4 py-3 text-label-md text-on-surface-muted text-right">
                    Action
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredHistory.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-4 py-10 text-center text-body-md text-on-surface-muted">
                      No analysis records match your current filters.
                    </td>
                  </tr>
                ) : (
                  filteredHistory.map((item) => {
                    const Icon =
                      item.category === 'trend'
                        ? TrendingUp
                        : item.category === 'users'
                          ? Users
                          : item.category === 'margin'
                            ? Percent
                            : BarChart2;
                    return (
                      <tr key={item.id} className="hover:bg-surface-secondary/60 transition-colors">
                        <td className="px-4 py-3.5 max-w-md">
                          <div className="flex items-start gap-3 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 mt-0.5 ${
                                item.category === 'trend' || item.category === 'margin'
                                  ? 'text-secondary'
                                  : 'text-indigo'
                              }`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <p className="text-body-md font-medium text-on-surface truncate">
                                {item.question}
                              </p>
                              <p className="text-label-sm text-on-surface-muted truncate mt-0.5">
                                {item.summary}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="font-mono text-mono-md text-on-surface-muted">
                            {item.datasetName}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap tabular-nums text-label-md text-on-surface-muted">
                          {item.dateLabel}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">{renderStatusBadge(item)}</td>
                        <td className="px-4 py-3.5 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <Button
                              variant="icon"
                              size="sm"
                              onClick={() => setPreviewItem(item)}
                              title="Quick preview"
                              aria-label={`Preview ${item.question}`}
                            >
                              <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => openHistoryInAnalyst(item)}
                            >
                              View Details
                            </Button>
                            <Button
                              variant="icon"
                              size="sm"
                              onClick={() => {
                                if (previewItem?.id === item.id) setPreviewItem(null);
                                deleteHistoryItem(item.id);
                              }}
                              title="Delete entry"
                              aria-label={`Delete analysis ${item.question}`}
                              className="hover:text-on-error-container hover:border-error/50"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {filteredHistory.length > 0 && (
            <div className="px-4 py-3 bg-surface-secondary/50 border-t border-border text-label-sm text-on-surface-muted tabular-nums">
              Showing {filteredHistory.length} of {history.length} analysis record(s)
            </div>
          )}
        </section>
      )}

      {/* Quick Preview Modal */}
      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.question ?? ''}
        subtitle={
          previewItem ? `${previewItem.datasetName} · ${previewItem.dateLabel}` : ''
        }
        maxWidth="max-w-2xl"
        actions={
          previewItem ? (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                openHistoryInAnalyst(previewItem);
                setPreviewItem(null);
              }}
            >
              Open in AI Analyst
            </Button>
          ) : undefined
        }
      >
        {previewItem && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-2">
              {renderStatusBadge(previewItem)}
              {previewItem.verification && (
                <Badge tone="neutral" className="font-mono">
                  {previewItem.verification.operation} ·{' '}
                  {previewItem.verification.rowsEvaluated.toLocaleString()} rows
                </Badge>
              )}
            </div>
            <p className="text-body-md text-on-surface leading-relaxed">{previewItem.summary}</p>
            {previewItem.verification?.notes && (
              <div className="p-3 rounded-lg bg-surface-secondary border border-border text-label-md text-on-surface-muted">
                {previewItem.verification.notes}
              </div>
            )}
            <div className="flex flex-col gap-2.5 pt-2 border-t border-border">
              <h3 className="text-label-md text-on-surface-muted">Saved Conversation Turns</h3>
              {previewItem.messages.map((m) => (
                <div
                  key={m.id}
                  className={`p-3 rounded-lg border text-body-md ${
                    m.role === 'user'
                      ? 'bg-primary-container border-indigo/40 text-on-surface'
                      : 'bg-surface-secondary border-border text-on-surface-muted'
                  }`}
                >
                  <div className="text-label-sm font-medium mb-1 text-on-surface">
                    {m.role === 'user' ? 'Question' : 'AI Analyst'} · {m.timestamp}
                  </div>
                  <p className="leading-relaxed">{m.structured?.summary ?? m.text}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </Modal>

      {/* Clear All Confirmation Modal */}
      <Modal
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Clear all analysis history?"
        maxWidth="max-w-md"
      >
        <div className="flex flex-col gap-5">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-lg bg-error-container text-on-error-container border border-error/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" aria-hidden="true" />
            </div>
            <p className="text-body-md text-on-surface-muted leading-relaxed">
              This will permanently remove all{' '}
              <span className="text-on-surface font-semibold tabular-nums">{history.length}</span>{' '}
              saved query record(s){' '}
              {user ? 'from your account and workspace' : 'from this browser'}. You can export a JSON
              backup before clearing.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2 pt-4 border-t border-border">
            <Button variant="secondary" onClick={handleExportHistory}>
              <Download className="w-3.5 h-3.5" aria-hidden="true" />
              Backup JSON
            </Button>
            <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                clearHistory();
                setConfirmOpen(false);
              }}
            >
              Confirm Clear
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
