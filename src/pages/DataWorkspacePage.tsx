import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Columns3,
  CopyCheck,
  FolderOpen,
  HardDrive,
  RefreshCw,
  Rows3,
  Search,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { Badge, Button, Card, EmptyState, PageHeader, Select } from '../components/ui';
import { useWorkspace } from '../context/WorkspaceContext';
import { parseUploadedFile, toNumber } from '../lib/dataEngine';

const PAGE_SIZE_OPTIONS = [6, 12, 25, 50];

export function DataWorkspacePage() {
  const {
    datasets,
    activeDataset,
    setActiveDatasetId,
    addUploadedDataset,
    deleteDataset,
    workspaceLoading,
    refreshWorkspace,
  } = useWorkspace();

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(6);
  const [showAllCols, setShowAllCols] = useState(false);
  const [sortCol, setSortCol] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const previewColumns = useMemo(
    () => (showAllCols ? activeDataset.columns : activeDataset.columns.slice(0, 6)),
    [activeDataset.columns, showAllCols],
  );
  const hiddenColCount = Math.max(0, activeDataset.columns.length - 6);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    let list = activeDataset.rows;
    if (q) {
      list = list.filter((row) =>
        Object.values(row).some((val) => String(val ?? '').toLowerCase().includes(q)),
      );
    }
    if (sortCol) {
      const colInfo = activeDataset.columns.find((c) => c.name === sortCol);
      const isNum = colInfo?.kind === 'NUM';
      list = [...list].sort((a, b) => {
        const av = isNum ? toNumber(a[sortCol]) : String(a[sortCol] ?? '').toLowerCase();
        const bv = isNum ? toNumber(b[sortCol]) : String(b[sortCol] ?? '').toLowerCase();
        if (av < bv) return sortDir === 'asc' ? -1 : 1;
        if (av > bv) return sortDir === 'asc' ? 1 : -1;
        return 0;
      });
    }
    return list;
  }, [activeDataset, searchQuery, sortCol, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pageRows = filteredRows.slice((safePage - 1) * pageSize, safePage * pageSize);

  const handleSort = (colName: string) => {
    if (sortCol === colName) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortCol(colName);
      setSortDir('desc');
    }
  };

  const handleFiles = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    setUploadProgress(20);
    const timer = window.setInterval(() => {
      setUploadProgress((p) => (p < 85 ? p + 15 : p));
    }, 120);
    try {
      const parsed = await parseUploadedFile(file);
      setUploadProgress(100);
      addUploadedDataset(parsed);
      setPage(1);
      setSearchQuery('');
      setSortCol(null);
      setShowAllCols(false);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Unable to parse uploaded file.');
    } finally {
      window.clearInterval(timer);
      window.setTimeout(() => {
        setUploading(false);
        setUploadProgress(0);
      }, 220);
    }
  };

  const totalCells = activeDataset.rows.length * Math.max(1, activeDataset.columns.length);
  const missingPct = ((activeDataset.missingCells / totalCells) * 100).toFixed(1);
  const isCleanNulls = activeDataset.missingCells === 0;
  const isCleanDupes = activeDataset.duplicateRows === 0;

  return (
    <div className="flex flex-col gap-6">
      {/* Page Header & Dataset Selector */}
      <PageHeader
        title="Data Workspace"
        description="Upload your dataset, inspect schema statistics, and explore rows."
        badge={
          activeDataset.isSample ? (
            <Badge tone="warning">Sample Dataset</Badge>
          ) : (
            <Badge tone="success">Uploaded Dataset</Badge>
          )
        }
        actions={
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <label htmlFor="dataset-selector" className="text-label-md text-on-surface-muted shrink-0">
              Active dataset:
            </label>
            <Select
              id="dataset-selector"
              value={activeDataset.id}
              onChange={(e) => {
                setActiveDatasetId(e.target.value);
                setPage(1);
                setSortCol(null);
                setSearchQuery('');
              }}
              className="flex-1 sm:flex-none max-w-full sm:max-w-[260px]"
            >
              {datasets.map((ds) => (
                <option key={ds.id} value={ds.id}>
                  {ds.name} {ds.isSample ? '(Sample)' : ''}
                </option>
              ))}
            </Select>
            <Button
              variant="icon"
              onClick={() => void refreshWorkspace()}
              disabled={workspaceLoading}
              title="Refresh saved datasets"
              aria-label="Refresh saved datasets"
            >
              <RefreshCw className={`w-4 h-4 ${workspaceLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            </Button>
            {!activeDataset.isSample && (
              <Button
                variant="icon"
                onClick={() => deleteDataset(activeDataset.id)}
                title="Delete uploaded dataset"
                aria-label={`Delete ${activeDataset.name}`}
                className="hover:text-on-error-container hover:border-error/50"
              >
                <Trash2 className="w-4 h-4" aria-hidden="true" />
              </Button>
            )}
          </div>
        }
      />

      {/* A. Drag-and-Drop Upload Section */}
      <section
        aria-label="Dataset upload"
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          void handleFiles(e.dataTransfer.files[0]);
        }}
        className={`bg-surface border border-dashed rounded-lg p-5 sm:p-8 flex flex-col items-center justify-center text-center gap-3 transition-colors ${
          dragging ? 'border-indigo bg-primary-container/20' : 'border-indigo/50 hover:border-indigo'
        }`}
      >
        <div className="w-12 h-12 rounded-lg bg-primary-container text-on-primary-container border border-indigo/30 flex items-center justify-center">
          <UploadCloud className="w-6 h-6" aria-hidden="true" />
        </div>
        <div className="flex flex-col gap-1">
          <h2 className="text-headline-md text-on-surface">
            {uploading ? 'Parsing & profiling dataset...' : 'Drop your file here'}
          </h2>
          <p className="text-body-md text-on-surface-muted">
            CSV, TSV, XLSX, and XLS supported · Maximum file size: 50MB
          </p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,.tsv,.xlsx,.xls"
          onChange={(e) => {
            void handleFiles(e.target.files?.[0]);
            e.target.value = '';
          }}
          className="hidden"
        />
        <Button
          variant="primary"
          loading={uploading}
          onClick={() => fileInputRef.current?.click()}
        >
          {!uploading && <FolderOpen className="w-4 h-4 shrink-0" aria-hidden="true" />}
          Or browse files
        </Button>

        {uploading && (
          <div className="w-full max-w-xs mt-1">
            <div className="h-1.5 w-full rounded-full bg-surface-secondary overflow-hidden border border-border">
              <div
                className="h-full bg-indigo transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
            <p className="text-label-sm text-on-surface-muted mt-1 tabular-nums">
              Profiling schema &amp; statistics... {uploadProgress}%
            </p>
          </div>
        )}

        {uploadError && (
          <div className="mt-2 inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-error-container text-on-error-container border border-error/30 text-label-md">
            <AlertCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{uploadError}</span>
          </div>
        )}
      </section>

      {/* C. Dataset Summary KPIs */}
      <section
        aria-label="Dataset summary metrics"
        className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-5 items-stretch"
      >
        <Card className="flex items-center justify-between gap-3 rounded-lg h-full">
          <div className="min-w-0">
            <h3 className="text-label-md text-on-surface-muted">Total Rows</h3>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">
              {activeDataset.displayRowCount.toLocaleString()}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center border border-indigo/30 shrink-0">
            <Rows3 className="w-4 h-4" aria-hidden="true" />
          </div>
        </Card>

        <Card className="flex items-center justify-between gap-3 rounded-lg h-full">
          <div className="min-w-0">
            <h3 className="text-label-md text-on-surface-muted">Total Columns</h3>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">
              {activeDataset.columns.length}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-secondary-container text-on-secondary-container flex items-center justify-center border border-secondary/30 shrink-0">
            <Columns3 className="w-4 h-4" aria-hidden="true" />
          </div>
        </Card>

        <Card className="flex items-center justify-between gap-3 rounded-lg h-full">
          <div className="min-w-0">
            <h3 className="text-label-md text-on-surface-muted">Duplicates</h3>
            <p
              className={`text-headline-lg tabular-nums mt-1 ${
                isCleanDupes ? 'text-on-surface' : 'text-on-warning-container'
              }`}
            >
              {activeDataset.duplicateRows.toLocaleString()}
            </p>
          </div>
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center border shrink-0 ${
              isCleanDupes
                ? 'bg-success-container text-on-success-container border-success/30'
                : 'bg-warning-container text-on-warning-container border-warning/30'
            }`}
          >
            <CopyCheck className="w-4 h-4" aria-hidden="true" />
          </div>
        </Card>

        <Card className="flex items-center justify-between gap-3 rounded-lg h-full">
          <div className="min-w-0">
            <h3 className="text-label-md text-on-surface-muted">File Size</h3>
            <p className="text-headline-lg text-on-surface tabular-nums mt-1">
              {activeDataset.fileSizeLabel}
            </p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-primary-container text-on-primary-container flex items-center justify-center border border-indigo/30 shrink-0">
            <HardDrive className="w-4 h-4" aria-hidden="true" />
          </div>
        </Card>
      </section>

      {/* D & E. Dataset Preview Table + Schema & Data Quality */}
      {activeDataset.rows.length === 0 ? (
        <EmptyState
          icon={<Rows3 className="w-6 h-6" aria-hidden="true" />}
          title="No dataset rows loaded"
          description="Upload a CSV, TSV, or Excel file above to preview records, inspect data quality, and profile every column."
          action={
            <Button variant="primary" onClick={() => fileInputRef.current?.click()}>
              <FolderOpen className="w-4 h-4" aria-hidden="true" />
              Upload Dataset
            </Button>
          }
        />
      ) : (
        <section className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* Dataset Preview Table */}
          <div className="xl:col-span-8 bg-surface border border-border rounded-lg overflow-hidden">
            <div className="p-4 border-b border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-headline-md text-on-surface">Dataset Preview</h2>
                  {hiddenColCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowAllCols((v) => !v)}
                      className="text-label-sm text-on-primary-container hover:underline cursor-pointer"
                    >
                      {showAllCols ? 'Show first 6 cols' : `Show all ${activeDataset.columns.length} cols`}
                    </button>
                  )}
                </div>
                <p className="font-mono text-label-md text-on-surface-muted truncate">
                  {activeDataset.name}
                </p>
              </div>
              <div className="relative w-full sm:w-64 shrink-0">
                <Search
                  className="w-4 h-4 text-on-surface-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setPage(1);
                  }}
                  aria-label="Search table rows"
                  placeholder="Search table..."
                  className="w-full pl-9 pr-3 py-1.5 rounded-lg bg-surface-secondary border border-border text-on-surface text-body-md placeholder-on-surface-muted focus:border-indigo focus:ring-1 focus:ring-indigo focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-secondary border-b border-border">
                    {previewColumns.map((col) => {
                      const isSorted = sortCol === col.name;
                      const SortIcon = !isSorted
                        ? ArrowUpDown
                        : sortDir === 'asc'
                          ? ArrowUp
                          : ArrowDown;
                      return (
                        <th
                          key={col.name}
                          scope="col"
                          className={`px-4 py-3 text-label-md text-on-surface-muted whitespace-nowrap ${
                            col.kind === 'NUM' ? 'text-right' : 'text-left'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => handleSort(col.name)}
                            className={`inline-flex items-center gap-1 hover:text-on-surface transition-colors cursor-pointer ${
                              col.kind === 'NUM' ? 'flex-row-reverse' : ''
                            } ${isSorted ? 'text-on-surface font-semibold' : ''}`}
                          >
                            <span>{col.name}</span>
                            <SortIcon
                              className={`w-3.5 h-3.5 ${isSorted ? 'text-indigo opacity-100' : 'opacity-60'}`}
                              aria-hidden="true"
                            />
                          </button>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {pageRows.length === 0 ? (
                    <tr>
                      <td
                        colSpan={Math.max(1, previewColumns.length)}
                        className="px-4 py-10 text-center text-body-md text-on-surface-muted"
                      >
                        No rows match &ldquo;{searchQuery}&rdquo;.
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((row, rIdx) => (
                      <tr
                        key={`row-${safePage}-${rIdx}`}
                        className="hover:bg-surface-secondary/60 transition-colors"
                      >
                        {previewColumns.map((col, cIdx) => {
                          const raw = row[col.name];
                          const isNum = col.kind === 'NUM';
                          const isProfit = /profit|margin/i.test(col.name) && isNum;
                          const displayVal =
                            raw === null || raw === undefined || String(raw).trim() === ''
                              ? '—'
                              : isNum
                                ? Number(toNumber(raw)).toLocaleString()
                                : String(raw);
                          return (
                            <td
                              key={`${col.name}-${cIdx}`}
                              className={`px-4 py-3 text-body-md whitespace-nowrap ${
                                isNum ? 'text-right tabular-nums' : 'text-left'
                              } ${
                                isProfit
                                  ? 'text-on-success-container font-medium'
                                  : cIdx === 0
                                    ? 'text-on-surface font-medium'
                                    : 'text-on-surface-muted'
                              }`}
                            >
                              {displayVal}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="px-4 py-3 border-t border-border flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3 text-label-md text-on-surface-muted tabular-nums">
                <span>
                  {filteredRows.length === 0
                    ? 'Showing 0 rows'
                    : searchQuery.trim()
                      ? `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(
                          safePage * pageSize,
                          filteredRows.length,
                        )} of ${filteredRows.length.toLocaleString()} matching rows`
                      : `Showing ${(safePage - 1) * pageSize + 1}–${Math.min(
                          safePage * pageSize,
                          filteredRows.length,
                        )} of ${activeDataset.displayRowCount.toLocaleString()} rows`}
                  {!searchQuery.trim() && filteredRows.length < activeDataset.displayRowCount
                    ? ' (indexed preview)'
                    : ''}
                </span>
                <label className="inline-flex items-center gap-1.5 text-label-sm">
                  <span>Rows:</span>
                  <select
                    value={pageSize}
                    onChange={(e) => {
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }}
                    aria-label="Rows per page"
                    className="px-2 py-0.5 rounded bg-surface-secondary border border-border text-on-surface text-label-sm cursor-pointer focus:border-indigo focus:outline-none"
                  >
                    {PAGE_SIZE_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>
                        {sz}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </Button>
                <span className="px-2.5 py-1 rounded-lg bg-primary-container text-on-primary-container text-label-md tabular-nums">
                  {safePage} / {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </Button>
              </div>
            </div>
          </div>

          {/* Schema & Data Quality */}
          <aside className="xl:col-span-4 bg-surface border border-border rounded-lg p-5 flex flex-col gap-4">
            <header>
              <h2 className="text-headline-md text-on-surface">Schema &amp; Data Quality</h2>
              <p className="text-body-md text-on-surface-muted">
                Column types, nulls, distributions, and duplicate checks
              </p>
            </header>

            <div className="flex flex-col gap-2 max-h-[420px] overflow-y-auto pr-1">
              {activeDataset.columns.map((col) => {
                const nullPct =
                  col.nullPct !== undefined
                    ? col.nullPct
                    : activeDataset.rows.length > 0
                      ? Number(((col.missing / activeDataset.rows.length) * 100).toFixed(1))
                      : 0;
                return (
                  <div
                    key={col.name}
                    className="p-3 rounded-lg bg-surface-secondary border border-border flex flex-col gap-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-mono-md text-on-surface truncate">
                          {col.name}
                        </div>
                        <div className="text-label-sm text-on-surface-muted tabular-nums">
                          {col.dtype} · {col.missing} missing ({nullPct}%) · {col.uniqueCount} unique
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded font-mono text-[11px] font-medium shrink-0 ${
                          col.kind === 'NUM'
                            ? 'bg-secondary-container text-on-secondary-container'
                            : 'bg-primary-container text-on-primary-container'
                        }`}
                      >
                        {col.kind}
                      </span>
                    </div>
                    {col.kind === 'NUM' && col.min !== undefined && col.max !== undefined && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1 pt-1.5 border-t border-border/60 font-mono text-[10px] text-on-surface-muted tabular-nums">
                        <span>min {col.min.toLocaleString()}</span>
                        <span>max {col.max.toLocaleString()}</span>
                        <span>avg {col.mean?.toLocaleString() ?? '—'}</span>
                        <span>med {col.median?.toLocaleString() ?? '—'}</span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="pt-3 border-t border-border flex flex-col gap-2 text-label-md">
              <div className="flex items-center justify-between gap-2">
                <span className="text-on-surface-muted">Missing Values Summary</span>
                <span
                  className={`font-medium tabular-nums ${
                    isCleanNulls ? 'text-on-success-container' : 'text-on-warning-container'
                  }`}
                >
                  {missingPct}% ({activeDataset.missingCells.toLocaleString()} cells)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-on-surface-muted">Duplicate Rows</span>
                <span
                  className={`font-medium tabular-nums ${
                    isCleanDupes ? 'text-on-success-container' : 'text-on-warning-container'
                  }`}
                >
                  {activeDataset.duplicateRows.toLocaleString()} detected
                </span>
              </div>
            </div>
          </aside>
        </section>
      )}
    </div>
  );
}
