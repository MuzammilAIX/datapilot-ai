import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type { ChartDatum, ColumnInfo, ColumnKind, DataRow, DatasetRecord } from '../types';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatCurrencyCompact(value: number): string {
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) {
    const k = abs / 1_000;
    return `${sign}$${k >= 100 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}k`;
  }
  return `${sign}$${Math.round(abs).toLocaleString()}`;
}

export function formatNumberExact(value: number): string {
  return Math.round(value).toLocaleString();
}

export function formatDateShort(date: Date): string {
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function formatTimestamp(date: Date): string {
  const datePart = date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  });
  return `${datePart} · ${timePart}`;
}

function isNumericValue(val: unknown): boolean {
  if (typeof val === 'number') return Number.isFinite(val);
  if (typeof val !== 'string') return false;
  const cleaned = val.trim().replace(/[$,%]/g, '').replace(/,/g, '');
  if (!cleaned) return false;
  return !Number.isNaN(Number(cleaned));
}

export function toNumber(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val !== 'string') return 0;
  const cleaned = val.trim().replace(/[$,%]/g, '').replace(/,/g, '');
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : 0;
}

function isDateValue(val: unknown): boolean {
  if (typeof val !== 'string') return false;
  const trimmed = val.trim();
  if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(trimmed) && !/^[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}$/.test(trimmed)) {
    return false;
  }
  return !Number.isNaN(Date.parse(trimmed));
}

export function sanitizeFilename(rawName: string): string {
  const base = rawName.split(/[\\/]/).pop() ?? 'dataset.csv';
  // Strip control characters and disallowed filesystem characters
  const cleaned = base
    .replace(/[\u0000-\u001F\u007F<>:"/\\|?*]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .trim();
  const safe = cleaned || 'dataset.csv';
  if (safe.length <= 120) return safe;
  const dotIdx = safe.lastIndexOf('.');
  if (dotIdx > 0 && safe.length - dotIdx <= 8) {
    const ext = safe.slice(dotIdx);
    return `${safe.slice(0, 120 - ext.length)}${ext}`;
  }
  return safe.slice(0, 120);
}

function computeMedian(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

export function inferSchema(rows: DataRow[]): {
  columns: ColumnInfo[];
  missingCells: number;
  duplicateRows: number;
} {
  if (rows.length === 0) {
    return { columns: [], missingCells: 0, duplicateRows: 0 };
  }

  const keySet = new Set<string>();
  for (const row of rows) {
    Object.keys(row).forEach((k) => keySet.add(k));
  }
  const keys = Array.from(keySet);

  let missingCells = 0;
  const columns: ColumnInfo[] = keys.map((name) => {
    let missing = 0;
    let numericHits = 0;
    let dateHits = 0;
    let nonEmpty = 0;
    const numericVals: number[] = [];
    const uniqueValues = new Set<string>();

    for (const row of rows) {
      const val = row[name];
      if (val === null || val === undefined || String(val).trim() === '') {
        missing += 1;
        missingCells += 1;
        continue;
      }
      nonEmpty += 1;
      uniqueValues.add(String(val).trim());
      if (isNumericValue(val)) {
        numericHits += 1;
        numericVals.push(toNumber(val));
      } else if (isDateValue(val)) {
        dateHits += 1;
      }
    }

    let kind: ColumnKind = 'TEXT';
    let dtype = 'string';
    if (nonEmpty > 0 && numericHits / nonEmpty >= 0.85) {
      kind = 'NUM';
      dtype = 'float64';
    } else if (nonEmpty > 0 && dateHits / nonEmpty >= 0.8) {
      kind = 'DATE';
      dtype = 'datetime';
    } else if (nonEmpty > 0 && uniqueValues.size <= Math.max(8, Math.floor(rows.length * 0.25))) {
      kind = 'CAT';
      dtype = 'categorical';
    }

    const nullPct = Number(((missing / rows.length) * 100).toFixed(1));
    let numericStats: Pick<ColumnInfo, 'min' | 'max' | 'mean' | 'median'> = {};
    if (kind === 'NUM' && numericVals.length > 0) {
      const sorted = [...numericVals].sort((a, b) => a - b);
      const sum = sorted.reduce((acc, v) => acc + v, 0);
      numericStats = {
        min: Number(sorted[0].toFixed(2)),
        max: Number(sorted[sorted.length - 1].toFixed(2)),
        mean: Number((sum / sorted.length).toFixed(2)),
        median: Number(computeMedian(sorted).toFixed(2)),
      };
    }

    return {
      name,
      dtype,
      kind,
      missing,
      nullPct,
      uniqueCount: uniqueValues.size,
      ...numericStats,
    };
  });

  const seenHashes = new Set<string>();
  let duplicateRows = 0;
  for (const row of rows) {
    const hash = keys.map((k) => String(row[k] ?? '')).join('\u0001');
    if (seenHashes.has(hash)) duplicateRows += 1;
    else seenHashes.add(hash);
  }

  return { columns, missingCells, duplicateRows };
}

export function normalizeUploadedRows(rawRows: DataRow[]): DataRow[] {
  if (rawRows.length === 0) return [];
  const rawKeys = Array.from(
    rawRows.reduce((set, row) => {
      Object.keys(row).forEach((k) => set.add(k));
      return set;
    }, new Set<string>()),
  );

  const used = new Map<string, number>();
  const keyMap = new Map<string, string>();
  rawKeys.forEach((rawKey, idx) => {
    const cleaned = rawKey
      .replace(/^\uFEFF/, '')
      .replace(/[\u0000-\u001F\u007F]/g, '')
      .trim();
    const base = !cleaned || /^__EMPTY(?:_\d+)?$/i.test(cleaned) ? `Column_${idx + 1}` : cleaned;
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    const finalName = seen === 0 ? base : `${base} (${seen + 1})`;
    keyMap.set(rawKey, finalName);
  });

  return rawRows.map((row) => {
    const normalized: DataRow = {};
    for (const [oldKey, newKey] of keyMap.entries()) {
      normalized[newKey] = row[oldKey];
    }
    return normalized;
  });
}

export async function parseUploadedFile(file: File): Promise<DatasetRecord> {
  const maxBytes = 50 * 1024 * 1024;
  if (file.size === 0) {
    throw new Error('The uploaded file is empty (0 bytes).');
  }
  if (file.size > maxBytes) {
    throw new Error('File exceeds the 50 MB maximum upload size.');
  }

  const lower = file.name.toLowerCase();
  let rows: DataRow[] = [];
  let format = 'CSV (UTF-8)';

  if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
    format = lower.endsWith('.tsv') ? 'TSV (UTF-8)' : 'CSV (UTF-8)';
    const rawText = await file.text();
    if (rawText.includes('\u0000')) {
      throw new Error('Invalid text encoding: file appears to contain binary null bytes rather than UTF-8 CSV/TSV text.');
    }
    const replacementCount = (rawText.match(/\uFFFD/g) ?? []).length;
    if (rawText.length > 0 && replacementCount / rawText.length > 0.05) {
      throw new Error('File encoding could not be decoded cleanly as UTF-8. Re-save as UTF-8 CSV and retry.');
    }
    const text = rawText.replace(/^\uFEFF/, '');
    const parsed = Papa.parse<DataRow>(text, {
      header: true,
      dynamicTyping: true,
      skipEmptyLines: true,
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(parsed.errors[0].message || 'Could not parse CSV file.');
    }
    rows = normalizeUploadedRows(parsed.data.filter((r) => r && Object.keys(r).length > 0));
  } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    format = lower.endsWith('.xlsx') ? 'Excel (.xlsx)' : 'Excel (.xls)';
    const buffer = await file.arrayBuffer();
    const workbook = XLSX.read(buffer, { type: 'array' });
    const firstSheet = workbook.SheetNames[0];
    if (!firstSheet) throw new Error('The uploaded Excel workbook contains no sheets.');
    const rawSheetRows = XLSX.utils.sheet_to_json<DataRow>(workbook.Sheets[firstSheet], { defval: '' });
    rows = normalizeUploadedRows(rawSheetRows.filter((r) => r && Object.keys(r).length > 0));
  } else {
    throw new Error('Unsupported file type. Please upload a CSV, TSV, XLSX, or XLS file.');
  }

  if (rows.length === 0) {
    throw new Error('The uploaded file has no data rows.');
  }

  const { columns, missingCells, duplicateRows } = inferSchema(rows);
  if (columns.length === 0) {
    throw new Error('No valid column headers were detected in the uploaded file.');
  }
  const safeName = sanitizeFilename(file.name);

  return {
    id: `ds-${Date.now()}`,
    name: safeName,
    format,
    uploadedAt: formatDateShort(new Date()),
    fileSizeBytes: file.size,
    fileSizeLabel: formatBytes(file.size),
    displayRowCount: rows.length,
    rows,
    columns,
    duplicateRows,
    missingCells,
    isSample: false,
  };
}

const MONTH_ORDER = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function isCurrencyLikeColumn(colName?: string): boolean {
  if (!colName) return false;
  return /sales|revenue|price|cost|profit|amount|usd|dollar|income|spend|budget|margin|value/i.test(colName);
}

export function isIdLikeColumn(colName?: string): boolean {
  if (!colName) return false;
  const trimmed = colName.trim();
  return (
    /^(?:id|idx|index|row_?id|row_?num|serial|serial_?no|sr_?no|rank|code|zip|zip_?code|postal|postal_?code|phone|mobile|sku|uuid|guid)$/i.test(
      trimmed,
    ) ||
    /(?:^|[_\s-])id$/i.test(trimmed) ||
    /[a-z0-9]Id$/.test(trimmed)
  );
}

function isAveragePreferredMetric(colName: string): boolean {
  return /avg|average|mean|rate|pct|percent|ratio|score|rating|age|temp|price|margin|wkts|wicket/i.test(colName);
}

function pickPreferredMetric(cols: ColumnInfo[], exclude?: string): ColumnInfo | undefined {
  const candidates = cols.filter(
    (c) => c.kind === 'NUM' && !isIdLikeColumn(c.name) && c.name !== exclude,
  );
  if (candidates.length === 0) return undefined;
  return (
    candidates.find((c) => /sales|revenue|amount|profit|total|score|runs|points|value|spend|cost/i.test(c.name)) ??
    candidates[0]
  );
}

function pickPreferredCategories(cols: ColumnInfo[]): ColumnInfo[] {
  const nonIdCats = cols.filter((c) => (c.kind === 'CAT' || c.kind === 'TEXT') && !isIdLikeColumn(c.name));
  const goodCardinality = nonIdCats.filter((c) => c.uniqueCount >= 2 && c.uniqueCount <= 40);
  const pool = goodCardinality.length > 0 ? goodCardinality : nonIdCats;
  // Prefer true CAT columns first, while preserving schema order within tier
  return [...pool].sort((a, b) => {
    const aCat = a.kind === 'CAT' ? 0 : 1;
    const bCat = b.kind === 'CAT' ? 0 : 1;
    return aCat - bCat;
  });
}

export function buildSuggestedPrompts(columns: ColumnInfo[]): string[] {
  if (!columns || columns.length === 0) {
    return ['Count records in this dataset', 'Generate summary report'];
  }

  const dateCol = columns.find(
    (c) =>
      c.kind === 'DATE' ||
      (c.kind !== 'NUM' && /(?:^|[_\s-])(date|month|year|quarter|week|time|day)(?:$|[_\s-])/i.test(c.name)),
  );
  const primaryMetric = pickPreferredMetric(columns);
  const secondaryMetric = primaryMetric ? pickPreferredMetric(columns, primaryMetric.name) : undefined;
  const catCols = pickPreferredCategories(columns).filter((c) => c.name !== dateCol?.name);
  const primaryCat = catCols[0];
  const secondaryCat = catCols[1];

  const suggestions: string[] = [];
  const pushUnique = (text: string) => {
    if (text && !suggestions.includes(text)) suggestions.push(text);
  };

  if (dateCol && primaryMetric) {
    pushUnique(`Show ${primaryMetric.name} trend by ${dateCol.name}`);
  }

  if (primaryCat && primaryMetric) {
    if (isAveragePreferredMetric(primaryMetric.name)) {
      pushUnique(`Average ${primaryMetric.name} by ${primaryCat.name}`);
    } else {
      pushUnique(`Top 5 ${primaryCat.name} by ${primaryMetric.name}`);
    }
  }

  if (primaryCat) {
    pushUnique(`Count records by ${primaryCat.name}`);
  }
  if (secondaryCat && suggestions.length < 3) {
    pushUnique(`Count records by ${secondaryCat.name}`);
  }

  if (primaryMetric && secondaryMetric && suggestions.length < 4) {
    pushUnique(`Compare ${primaryMetric.name} vs ${secondaryMetric.name}`);
  } else if (primaryMetric && suggestions.length < 4) {
    pushUnique(`Show distribution of ${primaryMetric.name}`);
  }

  if (primaryMetric && !isAveragePreferredMetric(primaryMetric.name) && suggestions.length < 4) {
    pushUnique(`Calculate total ${primaryMetric.name}`);
  }

  // Fallback for categorical-only datasets
  if (suggestions.length < 4) {
    for (const col of catCols) {
      if (suggestions.length >= 4) break;
      pushUnique(`Top 5 ${col.name} by count`);
    }
  }

  pushUnique('Generate summary report');
  return suggestions.slice(0, 5);
}

export function computeDatasetAnalytics(
  dataset: DatasetRecord,
  dateFilter: 'Last 12 Months' | 'Q4 2026' | 'Q3 2026' = 'Last 12 Months',
  metricColOverride?: string,
) {
  const cols = dataset.columns;
  const overrideValid =
    metricColOverride && cols.some((c) => c.name === metricColOverride && c.kind === 'NUM')
      ? metricColOverride
      : undefined;
  const salesCol =
    overrideValid ??
    cols.find((c) => /sales|revenue|amount|total/i.test(c.name) && c.kind === 'NUM' && !isIdLikeColumn(c.name))?.name ??
    cols.find((c) => c.kind === 'NUM' && !isIdLikeColumn(c.name))?.name ??
    cols.find((c) => c.kind === 'NUM')?.name;
  const profitCol =
    cols.find((c) => /profit|margin|net|income/i.test(c.name) && c.kind === 'NUM' && c.name !== salesCol && !isIdLikeColumn(c.name))?.name ??
    cols.find((c) => c.kind === 'NUM' && c.name !== salesCol && !isIdLikeColumn(c.name))?.name ??
    cols.find((c) => c.kind === 'NUM' && c.name !== salesCol)?.name;
  const categoryCol =
    cols.find((c) => /category|department|segment|group/i.test(c.name) && c.kind !== 'NUM')?.name ??
    cols.find((c) => c.kind === 'CAT')?.name ??
    cols.find((c) => c.kind === 'TEXT')?.name;
  const productCol =
    cols.find((c) => /product|sku|item|name|title/i.test(c.name) && c.kind !== 'NUM')?.name ??
    cols.find((c) => c.kind === 'TEXT' && c.name !== categoryCol)?.name ??
    categoryCol;
  const monthCol = cols.find((c) => /month/i.test(c.name))?.name;
  const quarterCol = cols.find((c) => /quarter/i.test(c.name))?.name;

  let filteredRows = dataset.rows;
  let dateFilterMatched = true;
  if (dateFilter === 'Q4 2026') {
    if (quarterCol) {
      const matched = dataset.rows.filter((r) => String(r[quarterCol] ?? '').toUpperCase().includes('Q4'));
      if (matched.length > 0) filteredRows = matched;
      else dateFilterMatched = false;
    } else if (monthCol) {
      const matched = dataset.rows.filter((r) => ['Oct', 'Nov', 'Dec'].includes(String(r[monthCol] ?? '').slice(0, 3)));
      if (matched.length > 0) filteredRows = matched;
      else dateFilterMatched = false;
    } else {
      dateFilterMatched = false;
    }
  } else if (dateFilter === 'Q3 2026') {
    if (quarterCol) {
      const matched = dataset.rows.filter((r) => String(r[quarterCol] ?? '').toUpperCase().includes('Q3'));
      if (matched.length > 0) filteredRows = matched;
      else dateFilterMatched = false;
    } else if (monthCol) {
      const matched = dataset.rows.filter((r) => ['Jul', 'Aug', 'Sep'].includes(String(r[monthCol] ?? '').slice(0, 3)));
      if (matched.length > 0) filteredRows = matched;
      else dateFilterMatched = false;
    } else {
      dateFilterMatched = false;
    }
  }
  const isSalesCurrency = isCurrencyLikeColumn(salesCol);
  const isProfitCurrency = isCurrencyLikeColumn(profitCol);

  const totalSales = salesCol ? filteredRows.reduce((sum, r) => sum + toNumber(r[salesCol]), 0) : 0;
  const totalProfit = profitCol ? filteredRows.reduce((sum, r) => sum + toNumber(r[profitCol]), 0) : 0;
  const profitMarginPct = totalSales > 0 ? (totalProfit / totalSales) * 100 : 0;

  // Group sales & profit by category
  const categoryMap = new Map<string, { sales: number; profit: number }>();
  for (const row of filteredRows) {
    const key = categoryCol ? String(row[categoryCol] ?? 'Other').trim() || 'Other' : 'All';
    const current = categoryMap.get(key) ?? { sales: 0, profit: 0 };
    current.sales += salesCol ? toNumber(row[salesCol]) : 1;
    current.profit += profitCol ? toNumber(row[profitCol]) : 0;
    categoryMap.set(key, current);
  }
  const salesByCategory: ChartDatum[] = Array.from(categoryMap.entries())
    .map(([name, v]) => ({ name, value: Math.round(v.sales), secondary: Math.round(v.profit) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 8);

  const totalCatProfit = Array.from(categoryMap.values()).reduce((sum, v) => sum + v.profit, 0);
  const profitByCategory: ChartDatum[] = Array.from(categoryMap.entries())
    .map(([name, v]) => ({
      name,
      value: Math.round(totalCatProfit > 0 ? v.profit : v.sales),
    }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  // Group by product
  const productMap = new Map<string, number>();
  for (const row of filteredRows) {
    const key = productCol ? String(row[productCol] ?? 'Item').trim() || 'Item' : 'All';
    productMap.set(key, (productMap.get(key) ?? 0) + (salesCol ? toNumber(row[salesCol]) : 1));
  }
  const productPerformance: ChartDatum[] = Array.from(productMap.entries())
    .map(([name, value]) => ({ name, value: Math.round(value) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);

  // Monthly trend
  const monthMap = new Map<string, { sales: number; profit: number }>();
  if (monthCol) {
    for (const row of filteredRows) {
      const m = String(row[monthCol] ?? '').trim().slice(0, 3);
      if (!m) continue;
      const cur = monthMap.get(m) ?? { sales: 0, profit: 0 };
      cur.sales += salesCol ? toNumber(row[salesCol]) : 1;
      cur.profit += profitCol ? toNumber(row[profitCol]) : 0;
      monthMap.set(m, cur);
    }
  } else {
    // Fallback: bucket rows evenly across up to 8 points
    const bucketCount = Math.min(8, Math.max(1, filteredRows.length));
    const bucketSize = Math.ceil(filteredRows.length / bucketCount);
    for (let i = 0; i < bucketCount; i++) {
      const slice = filteredRows.slice(i * bucketSize, (i + 1) * bucketSize);
      const label = `P${i + 1}`;
      const sales = slice.reduce((sum, r) => sum + (salesCol ? toNumber(r[salesCol]) : 1), 0);
      const profit = slice.reduce((sum, r) => sum + (profitCol ? toNumber(r[profitCol]) : 0), 0);
      monthMap.set(label, { sales, profit });
    }
  }

  const monthlyTrend: ChartDatum[] = Array.from(monthMap.entries())
    .sort((a, b) => {
      const ia = MONTH_ORDER.indexOf(a[0]);
      const ib = MONTH_ORDER.indexOf(b[0]);
      if (ia !== -1 && ib !== -1) return ia - ib;
      return a[0].localeCompare(b[0]);
    })
    .map(([name, v]) => ({ name, value: Math.round(v.sales), secondary: Math.round(v.profit) }));

  return {
    salesCol,
    profitCol,
    categoryCol,
    productCol,
    monthCol,
    quarterCol,
    isSalesCurrency,
    isProfitCurrency,
    filteredRowCount: filteredRows.length,
    dateFilterMatched,
    totalSales,
    totalProfit,
    profitMarginPct,
    salesByCategory,
    profitByCategory,
    productPerformance,
    monthlyTrend,
    summaryForAI: {
      totalRowsInFile: dataset.rows.length,
      sampledRowsComputed: filteredRows.length,
      dateFilterApplied: dateFilterMatched ? dateFilter : 'All available rows',
      primaryMetric: salesCol ?? null,
      secondaryMetric: profitCol ?? null,
      totalSales: Math.round(totalSales),
      totalProfit: Math.round(totalProfit),
      profitMarginPercent: Number(profitMarginPct.toFixed(1)),
      salesByCategory,
      profitByCategory,
      topProducts: productPerformance,
      monthlyTrend,
      missingCells: dataset.missingCells,
      duplicateRows: dataset.duplicateRows,
    },
  };
}

export function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportDatasetChartCsv(title: string, data: ChartDatum[]) {
  const lines = ['Label,Value,Secondary'];
  for (const row of data) {
    const label = `"${String(row.name).replace(/"/g, '""')}"`;
    lines.push(`${label},${row.value},${row.secondary ?? ''}`);
  }
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chart';
  downloadTextFile(`${safeName}.csv`, lines.join('\n'), 'text/csv;charset=utf-8;');
}

function serializeSvgWithComputedVars(container: HTMLElement): { svgText: string; width: number; height: number } | null {
  const svg = container.querySelector('svg');
  if (!svg) return null;
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const rect = svg.getBoundingClientRect();
  const width = Math.max(320, Math.round(rect.width || 640));
  const height = Math.max(200, Math.round(rect.height || 300));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));

  const styles = getComputedStyle(document.documentElement);
  const bg = styles.getPropertyValue('--dp-surface').trim() || '#151F30';
  const varMap = new Map<string, string>();
  ['--dp-axis-text', '--dp-grid-line', '--dp-surface', '--dp-surface-secondary', '--dp-on-surface', '--dp-background'].forEach((v) => {
    const val = styles.getPropertyValue(v).trim();
    if (val) varMap.set(v, val);
  });

  let raw = new XMLSerializer().serializeToString(clone);
  varMap.forEach((val, key) => {
    raw = raw.replaceAll(`var(${key})`, val);
  });

  const bgRect = `<rect width="${width}" height="${height}" fill="${bg}" />`;
  const svgText = raw.replace(/<svg([^>]*)>/, `<svg$1>${bgRect}`);
  return { svgText, width, height };
}

export function exportChartSvg(container: HTMLElement | null, title: string): boolean {
  if (!container) return false;
  const serialized = serializeSvgWithComputedVars(container);
  if (!serialized) return false;
  const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chart';
  downloadTextFile(`${safeName}.svg`, serialized.svgText, 'image/svg+xml;charset=utf-8;');
  return true;
}

export function exportChartPng(container: HTMLElement | null, title: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (!container) {
      resolve(false);
      return;
    }
    const serialized = serializeSvgWithComputedVars(container);
    if (!serialized) {
      resolve(false);
      return;
    }
    const scale = 2;
    const img = new Image();
    const svgBlob = new Blob([serialized.svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = serialized.width * scale;
        canvas.height = serialized.height * scale;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(false);
          return;
        }
        ctx.scale(scale, scale);
        ctx.drawImage(img, 0, 0, serialized.width, serialized.height);
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => {
          if (!blob) {
            resolve(false);
            return;
          }
          const dlUrl = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const safeName = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'chart';
          a.href = dlUrl;
          a.download = `${safeName}.png`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(dlUrl);
          resolve(true);
        }, 'image/png');
      } catch {
        URL.revokeObjectURL(url);
        resolve(false);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(false);
    };
    img.src = url;
  });
}

export function buildReportHtmlDocument(report: {
  title: string;
  datasetName: string;
  generatedLabel: string;
  executiveSummary: string;
  highlights: Array<{ label: string; value: string; context?: string }>;
  keyFindings: string[];
  recommendations: string[];
  methodology: string;
}): string {
  const escapeHtml = (s: string) =>
    s
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const highlightsHtml = report.highlights
    .map(
      (h) => `
      <div style="border:1px solid #d9e1ec;border-radius:10px;padding:16px;background:#f8fafc;">
        <div style="font-size:12px;color:#526076;margin-bottom:4px;">${escapeHtml(h.label)}</div>
        <div style="font-size:22px;font-weight:700;color:#0f172a;">${escapeHtml(h.value)}</div>
        ${h.context ? `<div style="font-size:12px;color:#64748b;margin-top:4px;">${escapeHtml(h.context)}</div>` : ''}
      </div>`,
    )
    .join('');

  const findingsHtml = report.keyFindings
    .map((f) => `<li style="margin-bottom:8px;line-height:1.6;">${escapeHtml(f)}</li>`)
    .join('');

  const recsHtml = report.recommendations
    .map((r) => `<li style="margin-bottom:8px;line-height:1.6;">${escapeHtml(r)}</li>`)
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.title)} — DataPilot AI</title>
</head>
<body style="font-family:'Inter',system-ui,sans-serif;max-width:840px;margin:0 auto;padding:48px 32px;color:#0f172a;background:#ffffff;">
  <div style="border-bottom:2px solid #4f46e5;padding-bottom:20px;margin-bottom:28px;">
    <div style="font-size:12px;font-weight:600;color:#4f46e5;letter-spacing:0.06em;text-transform:uppercase;">DataPilot AI · Executive Report</div>
    <h1 style="font-size:28px;margin:8px 0 6px;">${escapeHtml(report.title)}</h1>
    <div style="font-size:13px;color:#526076;">Dataset: ${escapeHtml(report.datasetName)} · Generated: ${escapeHtml(report.generatedLabel)}</div>
  </div>
  <section style="margin-bottom:28px;">
    <h2 style="font-size:16px;margin-bottom:10px;">Executive Summary</h2>
    <p style="font-size:14px;line-height:1.7;color:#334155;">${escapeHtml(report.executiveSummary)}</p>
  </section>
  <section style="margin-bottom:28px;display:grid;grid-template-columns:repeat(3,1fr);gap:16px;">
    ${highlightsHtml}
  </section>
  <section style="margin-bottom:28px;">
    <h2 style="font-size:16px;margin-bottom:10px;">Key Findings</h2>
    <ul style="font-size:14px;color:#334155;padding-left:20px;">${findingsHtml}</ul>
  </section>
  <section style="margin-bottom:28px;">
    <h2 style="font-size:16px;margin-bottom:10px;">Strategic Recommendations</h2>
    <ol style="font-size:14px;color:#334155;padding-left:20px;">${recsHtml}</ol>
  </section>
  <footer style="border-top:1px solid #d9e1ec;padding-top:16px;font-size:12px;color:#64748b;">
    <strong>Methodology:</strong> ${escapeHtml(report.methodology)}
  </footer>
</body>
</html>`;
}

export function buildScatterData(
  rows: DataRow[],
  xCol: string,
  yCol: string,
  labelCol?: string,
  maxPoints = 200,
): ChartDatum[] {
  const pts: ChartDatum[] = [];
  for (const row of rows) {
    const xv = row[xCol];
    const yv = row[yCol];
    if (xv === null || xv === undefined || String(xv).trim() === '') continue;
    if (yv === null || yv === undefined || String(yv).trim() === '') continue;
    if (!isNumericValue(xv) || !isNumericValue(yv)) continue;
    pts.push({
      name: labelCol ? String(row[labelCol] ?? `Row ${pts.length + 1}`) : `Row ${pts.length + 1}`,
      value: Number(toNumber(xv).toFixed(2)),
      secondary: Number(toNumber(yv).toFixed(2)),
    });
    if (pts.length >= maxPoints) break;
  }
  return pts;
}

export function buildHistogramData(rows: DataRow[], col: string, bins = 6): ChartDatum[] {
  const vals: number[] = [];
  for (const row of rows) {
    const raw = row[col];
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    if (!isNumericValue(raw)) continue;
    vals.push(toNumber(raw));
  }
  if (vals.length === 0) return [];
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const binCount = Math.max(2, Math.min(12, Math.floor(bins)));
  const width = max === min ? 1 : (max - min) / binCount;

  const result: ChartDatum[] = Array.from({ length: binCount }, (_, idx) => {
    const lo = min + idx * width;
    const hi = lo + width;
    const fmt = (n: number) => (Math.abs(n) >= 1000 ? `${(n / 1000).toFixed(1)}k` : `${Math.round(n)}`);
    return { name: `${fmt(lo)}–${fmt(hi)}`, value: 0 };
  });

  for (const v of vals) {
    const idx = max === min ? 0 : Math.min(binCount - 1, Math.floor((v - min) / width));
    result[idx].value += 1;
  }
  return result;
}

export function buildReportMarkdown(report: {
  title: string;
  datasetName: string;
  generatedLabel: string;
  executiveSummary: string;
  highlights: Array<{ label: string; value: string; context?: string }>;
  keyFindings: string[];
  recommendations: string[];
  methodology: string;
}): string {
  const lines: string[] = [
    `# ${report.title}`,
    '',
    `**Dataset:** ${report.datasetName}  `,
    `**Generated:** ${report.generatedLabel}  `,
    `**Source:** DataPilot AI — Conversational BI Workspace`,
    '',
    '## Executive Summary',
    '',
    report.executiveSummary,
    '',
    '## Key Metrics',
    '',
    ...report.highlights.map(
      (h) => `- **${h.label}:** ${h.value}${h.context ? ` (${h.context})` : ''}`,
    ),
    '',
    '## Key Findings',
    '',
    ...report.keyFindings.map((f) => `- ${f}`),
    '',
    '## Strategic Recommendations',
    '',
    ...report.recommendations.map((r, i) => `${i + 1}. ${r}`),
    '',
    '---',
    '',
    `**Methodology:** ${report.methodology}`,
    '',
  ];
  return lines.join('\n');
}

export function buildComputedSnapshotReport(
  dataset: DatasetRecord,
  options?: { title?: string; focus?: string },
) {
  const analytics = computeDatasetAnalytics(dataset);
  const fmtMetric = (val: number, isCurrency: boolean) =>
    isCurrency ? `$${Math.round(val).toLocaleString()}` : Math.round(val).toLocaleString();

  const primaryLabel = analytics.salesCol ?? 'Records';
  const totalFormatted = analytics.salesCol
    ? fmtMetric(analytics.totalSales, analytics.isSalesCurrency)
    : dataset.rows.length.toLocaleString();

  const topCategory = analytics.salesByCategory[0];
  const topProduct = analytics.productPerformance[0];
  const peakPeriod = [...analytics.monthlyTrend].sort((a, b) => b.value - a.value)[0];

  const highlights: Array<{ label: string; value: string; context?: string }> = [
    {
      label: `Total ${primaryLabel}`,
      value: totalFormatted,
      context: `Across ${dataset.rows.length.toLocaleString()} indexed rows`,
    },
    {
      label: topCategory ? `Top ${analytics.categoryCol ?? 'Group'}` : 'Columns Profiled',
      value: topCategory ? topCategory.name : String(dataset.columns.length),
      context: topCategory
        ? `${fmtMetric(topCategory.value, analytics.isSalesCurrency)}${analytics.totalSales > 0 ? ` (${((topCategory.value / analytics.totalSales) * 100).toFixed(1)}%)` : ''}`
        : `${dataset.columns.filter((c) => c.kind === 'NUM').length} numeric`,
    },
    {
      label: analytics.profitCol ? 'Blended Ratio' : 'Data Quality',
      value:
        analytics.profitCol && analytics.totalSales > 0
          ? `${analytics.profitMarginPct.toFixed(1)}%`
          : `${dataset.missingCells} missing`,
      context:
        analytics.profitCol && analytics.totalSales > 0
          ? `${analytics.profitCol}: ${fmtMetric(analytics.totalProfit, analytics.isProfitCurrency)}`
          : `${dataset.duplicateRows} duplicate row(s)`,
    },
  ];

  const keyFindings: string[] = [];
  if (topCategory) {
    const share = analytics.totalSales > 0 ? ` (${((topCategory.value / analytics.totalSales) * 100).toFixed(1)}% share)` : '';
    keyFindings.push(
      `Leading ${analytics.categoryCol ?? 'category'} is ${topCategory.name} at ${fmtMetric(topCategory.value, analytics.isSalesCurrency)}${share}.`,
    );
  }
  if (topProduct && topProduct.name !== topCategory?.name) {
    keyFindings.push(
      `Top ${analytics.productCol ?? 'item'} by ${primaryLabel} is ${topProduct.name} (${fmtMetric(topProduct.value, analytics.isSalesCurrency)}).`,
    );
  }
  if (peakPeriod) {
    keyFindings.push(
      `Highest period observed is ${peakPeriod.name} at ${fmtMetric(peakPeriod.value, analytics.isSalesCurrency)}.`,
    );
  }
  keyFindings.push(
    `Schema audit across ${dataset.rows.length.toLocaleString()} rows × ${dataset.columns.length} columns found ${dataset.missingCells} missing cell(s) and ${dataset.duplicateRows} duplicate row(s).`,
  );

  const recommendations: string[] = [];
  if (dataset.missingCells > 0 || dataset.duplicateRows > 0) {
    recommendations.push(
      `Review and clean ${dataset.missingCells} missing cell(s) and ${dataset.duplicateRows} duplicate row(s) in Data Workspace before executive distribution.`,
    );
  }
  if (topCategory && analytics.salesByCategory.length > 1) {
    recommendations.push(
      `Compare unit economics between ${topCategory.name} and ${analytics.salesByCategory[analytics.salesByCategory.length - 1].name} to uncover optimization opportunities.`,
    );
  }
  recommendations.push(
    'Use AI Analyst (with GEMINI_API_KEY configured) to investigate targeted root causes or generate narrative commentary on specific periods.',
  );

  const title = options?.title?.trim() || `${dataset.name} Data Snapshot`;
  const focusText = options?.focus?.trim();

  return {
    title,
    description: focusText
      ? focusText.slice(0, 140)
      : `Deterministic aggregate summary across ${dataset.rows.length.toLocaleString()} indexed rows of ${dataset.name}.`,
    executiveSummary: `Computed summary of ${dataset.name} covering ${dataset.rows.length.toLocaleString()} indexed rows and ${dataset.columns.length} columns. Total ${primaryLabel} equals ${totalFormatted}${analytics.profitCol && analytics.totalSales > 0 ? `, with ${analytics.profitCol} representing ${analytics.profitMarginPct.toFixed(1)}% (${fmtMetric(analytics.totalProfit, analytics.isProfitCurrency)})` : ''}.`,
    highlights,
    keyFindings,
    recommendations,
    methodology: `Calculated directly in-app from ${dataset.rows.length.toLocaleString()} indexed rows of ${dataset.name} using deterministic column aggregations. No generative AI text was fabricated.`,
  };
}

