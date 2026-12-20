import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Clock,
  Download,
  DownloadCloud,
  Eye,
  FileJson,
  FilePlus2,
  Files,
  FileText,
  FileX2,
  Printer,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { DynamicChart } from '../components/DynamicChart';
import { Badge, Button, EmptyState, Input, Modal, Select, Textarea } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { apiFetch } from '../lib/apiClient';
import {
  buildComputedSnapshotReport,
  buildReportMarkdown,
  computeDatasetAnalytics,
  downloadTextFile,
  formatBytes,
  formatDateShort,
  isCurrencyLikeColumn,
} from '../lib/dataEngine';
import { downloadReportPdf, getReportPdfByteSize } from '../lib/pdfReportGenerator';
import { resolveGeminiModel, getGeminiModelOption } from '../lib/geminiModels';
import type { ReportRecord } from '../types';

export function ReportsPage() {
  const {
    datasets,
    activeDataset,
    reports,
    history,
    health,
    settings,
    addReport,
    deleteReport,
    setRoute,
    showToast,
  } = useWorkspace();

  const activeModelId = resolveGeminiModel(settings.selectedModel, health.model);
  const activeModelMeta = getGeminiModelOption(activeModelId);
  const activeProviderName = activeModelMeta.provider === 'openai' ? 'OpenAI' : 'Gemini';
  const activeProviderSecret =
    activeModelMeta.provider === 'openai' ? 'OPENAI_API_KEY' : 'GEMINI_API_KEY';
  const activeProviderReady =
    health.httpStatus > 0 &&
    (activeModelMeta.provider === 'openai'
      ? Boolean(health.openaiConfigured)
      : Boolean(health.geminiConfigured));

  const [searchQuery, setSearchQuery] = useState('');
  const [datasetFilter, setDatasetFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [previewEmpty, setPreviewEmpty] = useState(false);

  const [previewReport, setPreviewReport] = useState<ReportRecord | null>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [builderDatasetId, setBuilderDatasetId] = useState<string>(activeDataset.id);
  const [reportTitle, setReportTitle] = useState('');
  const [reportFocus, setReportFocus] = useState(
    'Revenue performance, top categories, ratio efficiency, data quality, and strategic next steps.',
  );
  const [generating, setGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);

  useEffect(() => {
    setBuilderDatasetId(activeDataset.id);
  }, [activeDataset.id]);

  useEffect(() => {
    if (!previewReport && !builderOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!generating) setBuilderOpen(false);
        setPreviewReport(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewReport, builderOpen, generating]);

  const builderDataset = useMemo(
    () => datasets.find((d) => d.id === builderDatasetId) ?? activeDataset,
    [datasets, builderDatasetId, activeDataset],
  );

  const filteredReports = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return reports.filter((rep) => {
      if (datasetFilter !== 'all' && rep.datasetName !== datasetFilter) return false;
      if (statusFilter !== 'all' && rep.status !== statusFilter) return false;
      if (
        q &&
        !rep.title.toLowerCase().includes(q) &&
        !rep.datasetName.toLowerCase().includes(q) &&
        !rep.description.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [reports, searchQuery, datasetFilter, statusFilter]);

  const toSlug = (title: string) =>
    title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'report';

  const getReportContext = (report: ReportRecord) => {
    const matchingDataset = datasets.find((d) => d.name === report.datasetName);
    const matchingAnalyses = history.filter(
      (h) => h.datasetName === report.datasetName && !h.messages.some((m) => m.isSamplePreview),
    );
    return { dataset: matchingDataset, analyses: matchingAnalyses };
  };

  const handleDownloadPdf = (report: ReportRecord) => {
    const ctx = getReportContext(report);
    downloadReportPdf({
      report,
      dataset: ctx.dataset,
      analyses: ctx.analyses,
    });
    showToast(`Downloaded ${report.title} (PDF)`);
  };

  const handleDownloadMarkdown = (report: ReportRecord) => {
    const md = buildReportMarkdown(report);
    downloadTextFile(`${toSlug(report.title)}.md`, md, 'text/markdown;charset=utf-8;');
    showToast(`Downloaded ${report.title} (Markdown)`);
  };

  const handleDownloadJson = (report: ReportRecord) => {
    downloadTextFile(`${toSlug(report.title)}.json`, JSON.stringify(report, null, 2), 'application/json');
    showToast(`Downloaded ${report.title} (JSON)`);
  };

  const previewContext = useMemo(() => {
    if (!previewReport) return null;
    const dataset = datasets.find((d) => d.name === previewReport.datasetName);
    const analyses = history
      .filter((h) => h.datasetName === previewReport.datasetName && !h.messages.some((m) => m.isSamplePreview))
      .slice(0, 3);
    const analytics = dataset ? computeDatasetAnalytics(dataset) : null;
    return { dataset, analyses, analytics };
  }, [previewReport, datasets, history]);

  const finalizeNewReport = (
    draft: Omit<ReportRecord, 'id' | 'datasetName' | 'status' | 'generatedLabel' | 'generatedIso' | 'fileSizeLabel' | 'accent'>,
    datasetName: string,
    source: 'gemini' | 'computed',
  ) => {
    const now = new Date();
    const generatedLabel = formatDateShort(now);
    const draftRecord: ReportRecord = {
      id: `rep-${Date.now()}`,
      title: draft.title,
      datasetName,
      status: 'Ready',
      description: draft.description,
      generatedLabel,
      generatedIso: now.toISOString().slice(0, 10),
      fileSizeLabel: '0 KB',
      accent: reports.length % 2 === 0 ? 'primary' : 'secondary',
      executiveSummary: draft.executiveSummary,
      highlights: draft.highlights,
      keyFindings: draft.keyFindings,
      recommendations: draft.recommendations,
      methodology: draft.methodology,
      source,
      isSamplePreview: false,
    };

    const ctx = getReportContext(draftRecord);
    let pdfSize = 18_432;
    try {
      pdfSize = getReportPdfByteSize({
        report: draftRecord,
        dataset: ctx.dataset,
        analyses: ctx.analyses,
      });
    } catch {
      // Fallback size if PDF generation fails in test context
    }

    const newReport: ReportRecord = {
      ...draftRecord,
      fileSizeLabel: formatBytes(pdfSize),
    };

    addReport(newReport);
    setBuilderOpen(false);
    setReportTitle('');
    setPreviewEmpty(false);
    setPreviewReport(newReport);
  };

  const handleCreateSnapshot = () => {
    setGenError(null);
    const draft = buildComputedSnapshotReport(builderDataset, {
      title: reportTitle,
      focus: reportFocus,
    });
    finalizeNewReport(draft, builderDataset.name, 'computed');
  };

  const handleGenerateWithGemini = async (e: React.FormEvent) => {
    e.preventDefault();
    setGenError(null);
    setGenerating(true);
    try {
      const analytics = computeDatasetAnalytics(builderDataset);
      const realAnalyses = history
        .filter((h) => !h.messages.some((m) => m.isSamplePreview))
        .slice(0, 4)
        .map((h) => ({ question: h.question, summary: h.summary }));

      const res = await apiFetch(
        '/api/reports/generate',
        {
          method: 'POST',
          body: JSON.stringify({
            title: reportTitle.trim() || `${builderDataset.name} Executive Brief`,
            focus: reportFocus.trim(),
            model: activeModelId,
            datasetName: builderDataset.name,
            rowCount: builderDataset.rows.length,
            columns: builderDataset.columns.map((c) => ({
              name: c.name,
              type: c.dtype,
              missing: c.missing,
            })),
            summaryStats: analytics.summaryForAI,
            recentAnalyses: realAnalyses,
          }),
        },
        false,
      );

      let payload: {
        report?: {
          title: string;
          description: string;
          executiveSummary: string;
          highlights: Array<{ label: string; value: string; context?: string }>;
          keyFindings: string[];
          recommendations: string[];
          methodology: string;
        };
        error?: string;
      } = {};
      try {
        payload = (await res.json()) as typeof payload;
      } catch {
        payload = {};
      }

      if (!res.ok || !payload.report) {
        setGenError(payload.error || 'Could not generate report. Please try again or create a Data Snapshot.');
        return;
      }

      finalizeNewReport(payload.report, builderDataset.name, 'gemini');
    } catch {
      setGenError('Network error while reaching the report service. You can still create a deterministic Data Snapshot.');
    } finally {
      setGenerating(false);
    }
  };

  const datasetNames = Array.from(new Set([...datasets.map((d) => d.name), ...reports.map((r) => r.datasetName)]));
  const readyCount = reports.filter((r) => r.status === 'Ready').length;
  const liveCount = reports.filter((r) => !r.isSamplePreview).length;

  const getSourceBadge = (report: ReportRecord) => {
    if (report.isSamplePreview || report.source === 'sample') {
      return <Badge tone="warning">Sample</Badge>;
    }
    if (report.source === 'computed') {
      return <Badge tone="primary">Snapshot</Badge>;
    }
    if (report.source === 'gemini') {
      return <Badge tone="secondary">AI Report</Badge>;
    }
    return null;
  };

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <section className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-headline-lg text-on-surface tracking-tight">Reports</h1>
          <p className="text-body-md text-on-surface-muted mt-1">
            Preview, print, and download structured analytical reports.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setPreviewEmpty((v) => !v)}
          >
            {previewEmpty ? 'Show Reports' : 'Preview Empty State'}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              setGenError(null);
              setBuilderDatasetId(activeDataset.id);
              setBuilderOpen(true);
            }}
          >
            <FilePlus2 className="w-4 h-4 shrink-0" aria-hidden="true" />
            Generate Report
          </Button>
        </div>
      </section>

      {/* A. Summary KPIs */}
      <section aria-label="Report summary" className="grid grid-cols-1 sm:grid-cols-3 gap-5 items-stretch">
        <article className="bg-surface border border-border rounded-lg p-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-label-md text-on-surface-muted">Total Reports</h2>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">{reports.length}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center border border-indigo/30">
            <Files className="w-5 h-5" aria-hidden="true" />
          </div>
        </article>

        <article className="bg-surface border border-border rounded-lg p-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-label-md text-on-surface-muted">Ready / Live Reports</h2>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">
              {readyCount} <span className="text-label-md text-on-surface-muted">({liveCount} live)</span>
            </p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-secondary-container text-on-secondary-container flex items-center justify-center border border-secondary/30">
            <Clock className="w-5 h-5" aria-hidden="true" />
          </div>
        </article>

        <article className="bg-surface border border-border rounded-lg p-5 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-label-md text-on-surface-muted">Export Formats</h2>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">PDF · MD · JSON</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-success-container text-on-success-container flex items-center justify-center border border-success/30">
            <DownloadCloud className="w-5 h-5" aria-hidden="true" />
          </div>
        </article>
      </section>

      {/* C. Search & Filters */}
      <section className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <Input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search reports by title or dataset..."
            aria-label="Search reports"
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
            aria-label="Filter by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All Statuses</option>
            <option value="Ready">Ready</option>
            <option value="Archived">Archived</option>
          </Select>
        </div>
      </section>

      {/* B & D. Report Cards Grid or Empty State */}
      {previewEmpty || filteredReports.length === 0 ? (
        <EmptyState
          icon={<FileX2 className="w-6 h-6" aria-hidden="true" />}
          title={previewEmpty ? 'No analytical reports yet' : 'No matching reports found'}
          description="Generate a data snapshot directly from your dataset, draft an executive report with Gemini, or analyze trends in AI Analyst."
          action={
            <div className="flex flex-wrap justify-center gap-2.5">
              <Button
                variant="primary"
                onClick={() => {
                  setPreviewEmpty(false);
                  setGenError(null);
                  setBuilderOpen(true);
                }}
              >
                <FilePlus2 className="w-4 h-4" aria-hidden="true" />
                Generate Report
              </Button>
              <Button variant="secondary" onClick={() => setRoute('ai-analyst')}>
                Ask AI Analyst
              </Button>
            </div>
          }
        />
      ) : (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-stretch">
          {filteredReports.map((report) => (
            <article
              key={report.id}
              className="bg-surface border border-border rounded-lg p-5 flex flex-col justify-between gap-4 h-full"
            >
              <header className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-lg flex items-center justify-center border shrink-0 ${
                      report.accent === 'secondary'
                        ? 'bg-secondary-container text-on-secondary-container border-secondary/30'
                        : 'bg-primary-container text-on-primary-container border-indigo/30'
                    }`}
                  >
                    <FileText className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-title-md text-on-surface truncate">{report.title}</h2>
                    <p className="font-mono text-mono-md text-on-surface-muted truncate">
                      {report.datasetName}
                    </p>
                  </div>
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <Badge tone={report.status === 'Ready' ? 'success' : 'neutral'}>{report.status}</Badge>
                  {getSourceBadge(report)}
                </div>
              </header>

              <div className="flex flex-col gap-1.5">
                <p className="text-body-md text-on-surface-muted leading-relaxed">{report.description}</p>
                <p className="text-label-md text-on-surface-muted tabular-nums">
                  Generated {report.generatedLabel} · Printable ({report.fileSizeLabel})
                </p>
              </div>

              <footer className="flex items-center gap-2 pt-4 border-t border-border">
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  onClick={() => setPreviewReport(report)}
                >
                  <Eye className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  Preview
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  onClick={() => handleDownloadPdf(report)}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  PDF
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleDownloadMarkdown(report)}
                  title="Download Markdown"
                  aria-label={`Download ${report.title} as Markdown`}
                  className="font-mono px-2.5"
                >
                  .md
                </Button>
                <Button
                  variant="icon"
                  size="sm"
                  onClick={() => {
                    if (previewReport?.id === report.id) setPreviewReport(null);
                    deleteReport(report.id);
                  }}
                  title="Delete report"
                  aria-label={`Delete ${report.title}`}
                  className="hover:text-on-error-container hover:border-error/50"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                </Button>
              </footer>
            </article>
          ))}
        </section>
      )}

      {/* Report Preview Modal */}
      <Modal
        open={Boolean(previewReport)}
        onClose={() => setPreviewReport(null)}
        title={previewReport?.title ?? ''}
        subtitle={
          previewReport
            ? `${previewReport.datasetName} · Generated ${previewReport.generatedLabel}${
                previewReport.isSamplePreview ? ' · Sample preview' : ''
              }`
            : ''
        }
        maxWidth="max-w-3xl"
        actions={
          previewReport ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button variant="secondary" size="sm" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                Print
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handleDownloadJson(previewReport)}>
                <FileJson className="w-3.5 h-3.5" aria-hidden="true" />
                JSON
              </Button>
              <Button variant="secondary" size="sm" onClick={() => handleDownloadMarkdown(previewReport)}>
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                .md
              </Button>
              <Button variant="primary" size="sm" onClick={() => handleDownloadPdf(previewReport)}>
                <Download className="w-3.5 h-3.5" aria-hidden="true" />
                PDF
              </Button>
            </div>
          ) : undefined
        }
      >
        {previewReport && (
          <div className="flex flex-col gap-6">
            {previewReport.isSamplePreview && (
              <div className="rounded-lg border border-warning/40 bg-warning-container/60 px-3.5 py-2.5 text-label-md text-on-warning-container flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                <span>
                  Illustrative sample report from the Stitch design template. Generate a new snapshot or AI report for live dataset calculations.
                </span>
              </div>
            )}

            <div>
              <h3 className="text-label-md font-semibold text-on-primary-container mb-2">
                Executive Summary
              </h3>
              <p className="text-body-md text-on-surface leading-relaxed">
                {previewReport.executiveSummary}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {previewReport.highlights.map((h, idx) => (
                <div
                  key={`${h.label}-${idx}`}
                  className="bg-surface-secondary border border-border rounded-lg p-4"
                >
                  <div className="text-label-sm text-on-surface-muted">{h.label}</div>
                  <div className="text-headline-md text-on-surface tabular-nums mt-1">{h.value}</div>
                  {h.context && (
                    <div className="text-label-sm text-on-surface-muted mt-1">{h.context}</div>
                  )}
                </div>
              ))}
            </div>

            {previewContext?.analytics && previewContext.dataset && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-title-md text-on-surface">
                    Included Dataset Visualizations ({previewContext.dataset.name})
                  </h3>
                  <span className="text-label-sm text-on-surface-muted tabular-nums">
                    {previewContext.dataset.rows.length.toLocaleString()} rows · {previewContext.dataset.columns.length} cols
                  </span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  {previewContext.analytics.salesByCategory.length > 0 && (() => {
                    const salesName = previewContext.analytics.salesCol ?? '';
                    const isPct = /pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi/i.test(salesName);
                    const prefix = !isPct && isCurrencyLikeColumn(salesName) ? '$' : '';
                    const suffix = isPct ? '%' : '';
                    return (
                      <div className="bg-surface-secondary border border-border rounded-lg p-4">
                        <div className="text-label-md text-on-surface mb-2">
                          {previewContext.analytics.salesCol ?? 'Metric'} by{' '}
                          {previewContext.analytics.categoryCol ?? 'Group'}
                        </div>
                        <DynamicChart
                          type="horizontal-bar"
                          data={previewContext.analytics.salesByCategory}
                          valuePrefix={prefix}
                          valueSuffix={suffix}
                          height={180}
                        />
                      </div>
                    );
                  })()}
                  {previewContext.analytics.monthlyTrend.length >= 2 && (() => {
                    const salesName = previewContext.analytics.salesCol ?? '';
                    const isPct = /pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi/i.test(salesName);
                    const prefix = !isPct && isCurrencyLikeColumn(salesName) ? '$' : '';
                    const suffix = isPct ? '%' : '';
                    return (
                      <div className="bg-surface-secondary border border-border rounded-lg p-4">
                        <div className="text-label-md text-on-surface mb-2">
                          {previewContext.analytics.salesCol ?? 'Metric'} Trend
                        </div>
                        <DynamicChart
                          type="line"
                          data={previewContext.analytics.monthlyTrend}
                          valuePrefix={prefix}
                          valueSuffix={suffix}
                          height={180}
                        />
                      </div>
                    );
                  })()}
                </div>
              </div>
            )}

            {previewContext && previewContext.analyses.length > 0 && (
              <div className="flex flex-col gap-2.5">
                <h3 className="text-title-md text-on-surface">
                  Verified AI Analyst Findings ({previewContext.analyses.length})
                </h3>
                <div className="flex flex-col gap-2.5">
                  {previewContext.analyses.map((item) => (
                    <div
                      key={item.id}
                      className="bg-surface-secondary border border-border rounded-lg p-3.5 flex flex-col gap-1"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-label-md font-medium text-on-surface">
                          {item.question}
                        </span>
                        <Badge tone="success">
                          {item.verification?.status ?? item.status}
                        </Badge>
                      </div>
                      <p className="text-body-md text-on-surface-muted leading-relaxed">
                        {item.summary}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-title-md text-on-surface mb-2">Key Findings</h3>
              <ul className="flex flex-col gap-2 text-body-md text-on-surface-muted leading-relaxed">
                {previewReport.keyFindings.map((f, idx) => (
                  <li key={idx} className="flex gap-2">
                    <span className="text-indigo shrink-0">•</span>
                    <span>{f}</span>
                  </li>
                ))}
              </ul>
            </div>

            <div>
              <h3 className="text-title-md text-on-surface mb-2">Strategic Recommendations</h3>
              <ol className="flex flex-col gap-2 text-body-md text-on-surface-muted leading-relaxed list-decimal list-inside">
                {previewReport.recommendations.map((rec, idx) => (
                  <li key={idx}>{rec}</li>
                ))}
              </ol>
            </div>

            <div className="pt-4 border-t border-border text-label-md text-on-surface-muted">
              <span className="font-semibold text-on-surface">Methodology:</span>{' '}
              {previewReport.methodology}
            </div>
          </div>
        )}
      </Modal>

      {/* Generate Report Modal */}
      <Modal
        open={builderOpen}
        onClose={() => {
          if (!generating) setBuilderOpen(false);
        }}
        title="Generate Analytical Report"
        subtitle={`Create a deterministic snapshot or draft an executive brief with ${activeProviderName}`}
        maxWidth="max-w-lg"
      >
        <form onSubmit={(e) => void handleGenerateWithGemini(e)} className="flex flex-col gap-4">
          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Dataset</span>
            <Select
              value={builderDatasetId}
              onChange={(e) => setBuilderDatasetId(e.target.value)}
              className="w-full bg-surface-secondary"
            >
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.name} ({ds.rows.length.toLocaleString()} indexed rows)
                </option>
              ))}
            </Select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Report Title</span>
            <Input
              type="text"
              value={reportTitle}
              onChange={(e) => setReportTitle(e.target.value)}
              placeholder={`${builderDataset.name} Executive Brief`}
            />
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-on-surface">Analytical Focus</span>
            <Textarea
              rows={3}
              value={reportFocus}
              onChange={(e) => setReportFocus(e.target.value)}
            />
          </label>

          {!activeProviderReady && (
            <div className="rounded-lg border border-warning/40 bg-warning-container/60 px-3.5 py-2.5 text-label-md text-on-warning-container flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {health.status === 'offline'
                  ? 'Analysis backend is unreachable right now. Use Create Data Snapshot for a verified local report.'
                  : `${activeProviderSecret} is not configured on the server. Use Create Data Snapshot for an immediate deterministic report, or configure the key in Settings > Secrets.`}
              </span>
            </div>
          )}

          {genError && (
            <div className="inline-flex items-start gap-2 px-3 py-2 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{genError}</span>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-3 border-t border-border">
            <Button
              variant="secondary"
              disabled={generating}
              onClick={handleCreateSnapshot}
            >
              Create Data Snapshot
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={generating}
            >
              {!generating && <Sparkles className="w-4 h-4 shrink-0" aria-hidden="true" />}
              {generating
                ? `Generating with ${activeModelMeta.shortLabel}...`
                : `Generate with ${activeProviderName} (${activeModelMeta.shortLabel})`}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
