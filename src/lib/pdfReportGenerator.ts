import { jsPDF } from 'jspdf';
import { computeDatasetAnalytics, formatCurrencyCompact, isCurrencyLikeColumn } from './dataEngine';
import type { AnalysisHistoryItem, ChartDatum, DatasetRecord, ReportRecord } from '../types';

const PAGE_W = 210; // A4 portrait width (mm)
const PAGE_H = 297; // A4 portrait height (mm)
const MARGIN_X = 14;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const TOP_Y = 18;
const BOTTOM_Y = PAGE_H - 18;

const COLORS = {
  navy: [15, 23, 42] as [number, number, number],
  slate: [51, 65, 85] as [number, number, number],
  muted: [100, 116, 139] as [number, number, number],
  border: [217, 225, 236] as [number, number, number],
  cardBg: [248, 250, 252] as [number, number, number],
  white: [255, 255, 255] as [number, number, number],
  indigo: [79, 70, 229] as [number, number, number],
  indigoLight: [238, 242, 255] as [number, number, number],
  cyan: [6, 182, 212] as [number, number, number],
  cyanLight: [236, 254, 255] as [number, number, number],
  success: [22, 163, 74] as [number, number, number],
  successLight: [240, 253, 244] as [number, number, number],
  error: [220, 38, 38] as [number, number, number],
  warning: [217, 119, 6] as [number, number, number],
  warningLight: [255, 251, 235] as [number, number, number],
};

function sanitizePdfText(raw: string): string {
  // jsPDF built-in Helvetica uses WinAnsi; replace common Unicode glyphs cleanly
  return String(raw ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '-')
    .replace(/\u00B7/g, '|')
    .replace(/\u00D7/g, 'x')
    .replace(/[^\x20-\x7E\n\r\t\u00A0-\u00FF]/g, '');
}

function formatChartNumber(value: number, prefix = '', suffix = ''): string {
  if (!Number.isFinite(value)) return '0';
  if (suffix === '%') return `${value.toFixed(1)}%`;
  if (prefix === '$') return formatCurrencyCompact(value);
  if (Math.abs(value) >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (Math.abs(value) >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return Number.isInteger(value) ? value.toLocaleString() : value.toFixed(1);
}

interface Cursor {
  doc: jsPDF;
  y: number;
}

function ensureSpace(cursor: Cursor, neededMm: number): void {
  if (cursor.y + neededMm > BOTTOM_Y) {
    cursor.doc.addPage();
    cursor.y = TOP_Y;
  }
}

function drawSectionHeading(cursor: Cursor, title: string, accent: [number, number, number] = COLORS.indigo): void {
  ensureSpace(cursor, 14);
  const { doc } = cursor;
  doc.setFillColor(...accent);
  doc.rect(MARGIN_X, cursor.y, 2.5, 5.5, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLORS.navy);
  doc.text(sanitizePdfText(title), MARGIN_X + 5.5, cursor.y + 4.3);
  cursor.y += 9;
}

function drawWrappedParagraph(
  cursor: Cursor,
  text: string,
  opts?: { fontSize?: number; color?: [number, number, number]; indent?: number; lineHeight?: number },
): void {
  const { doc } = cursor;
  const fontSize = opts?.fontSize ?? 9.5;
  const lineHeight = opts?.lineHeight ?? 4.7;
  const indent = opts?.indent ?? 0;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fontSize);
  doc.setTextColor(...(opts?.color ?? COLORS.slate));

  const lines = doc.splitTextToSize(sanitizePdfText(text), CONTENT_W - indent) as string[];
  for (const line of lines) {
    ensureSpace(cursor, lineHeight + 2);
    doc.text(line, MARGIN_X + indent, cursor.y);
    cursor.y += lineHeight;
  }
}

function drawHorizontalBarChart(
  cursor: Cursor,
  opts: {
    title: string;
    subtitle?: string;
    data: ChartDatum[];
    valuePrefix?: string;
    valueSuffix?: string;
  },
): void {
  const items = opts.data.slice(0, 8);
  if (items.length === 0) return;

  const rowH = 7.5;
  const headerH = 12;
  const padBottom = 6;
  const boxH = headerH + items.length * rowH + padBottom;
  ensureSpace(cursor, boxH + 4);

  const { doc } = cursor;
  const startY = cursor.y;

  // Card frame
  doc.setFillColor(...COLORS.cardBg);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(MARGIN_X, startY, CONTENT_W, boxH, 2.5, 2.5, 'FD');

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...COLORS.navy);
  doc.text(sanitizePdfText(opts.title), MARGIN_X + 5, startY + 6.5);
  if (opts.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitizePdfText(opts.subtitle), MARGIN_X + CONTENT_W - 5, startY + 6.5, { align: 'right' });
  }

  const labelColW = 54;
  const valueColW = 24;
  const plotX = MARGIN_X + 5 + labelColW;
  const plotW = CONTENT_W - 12 - labelColW - valueColW;

  const values = items.map((d) => (Number.isFinite(d.value) ? d.value : 0));
  const minVal = Math.min(0, ...values);
  const maxVal = Math.max(0, ...values);
  const span = maxVal - minVal || 1;
  const zeroX = plotX + ((0 - minVal) / span) * plotW;

  // Zero axis line
  doc.setDrawColor(...COLORS.border);
  doc.setLineWidth(0.35);
  doc.line(zeroX, startY + headerH - 1, zeroX, startY + headerH + items.length * rowH - 1);

  items.forEach((item, idx) => {
    const ry = startY + headerH + idx * rowH;
    const rawLabel = sanitizePdfText(item.name);
    const shortLabel = rawLabel.length > 27 ? `${rawLabel.slice(0, 25)}...` : rawLabel;

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(...COLORS.slate);
    doc.text(shortLabel, MARGIN_X + 5, ry + 4.5);

    const val = Number.isFinite(item.value) ? item.value : 0;
    const barEnd = plotX + ((val - minVal) / span) * plotW;
    const bx = Math.min(zeroX, barEnd);
    const bw = Math.max(1.2, Math.abs(barEnd - zeroX));

    if (val < 0) {
      doc.setFillColor(...COLORS.error);
    } else if (idx % 2 === 0) {
      doc.setFillColor(...COLORS.indigo);
    } else {
      doc.setFillColor(...COLORS.cyan);
    }
    doc.roundedRect(bx, ry + 1.4, bw, 4.2, 0.8, 0.8, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.navy);
    const valStr = formatChartNumber(val, opts.valuePrefix, opts.valueSuffix);
    doc.text(valStr, MARGIN_X + CONTENT_W - 5, ry + 4.5, { align: 'right' });
  });

  cursor.y = startY + boxH + 5;
}

function drawLineChart(
  cursor: Cursor,
  opts: {
    title: string;
    subtitle?: string;
    data: ChartDatum[];
    valuePrefix?: string;
    valueSuffix?: string;
  },
): void {
  const items = opts.data.slice(0, 14);
  if (items.length < 2) return;

  const boxH = 56;
  ensureSpace(cursor, boxH + 4);
  const { doc } = cursor;
  const startY = cursor.y;

  doc.setFillColor(...COLORS.cardBg);
  doc.setDrawColor(...COLORS.border);
  doc.roundedRect(MARGIN_X, startY, CONTENT_W, boxH, 2.5, 2.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(...COLORS.navy);
  doc.text(sanitizePdfText(opts.title), MARGIN_X + 5, startY + 6.5);
  if (opts.subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitizePdfText(opts.subtitle), MARGIN_X + CONTENT_W - 5, startY + 6.5, { align: 'right' });
  }

  const plotX = MARGIN_X + 20;
  const plotY = startY + 13;
  const plotW = CONTENT_W - 26;
  const plotH = 31;

  const vals = items.map((d) => (Number.isFinite(d.value) ? d.value : 0));
  const rawMin = Math.min(...vals);
  const rawMax = Math.max(...vals);
  const minVal = rawMin > 0 ? 0 : rawMin;
  const maxVal = rawMax === minVal ? minVal + 1 : rawMax;
  const span = maxVal - minVal;

  // Horizontal grid lines + Y ticks
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  for (let i = 0; i <= 2; i += 1) {
    const frac = i / 2;
    const gy = plotY + plotH - frac * plotH;
    const tickVal = minVal + frac * span;
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(plotX, gy, plotX + plotW, gy);
    doc.setTextColor(...COLORS.muted);
    doc.text(formatChartNumber(tickVal, opts.valuePrefix, opts.valueSuffix), plotX - 2, gy + 1.2, {
      align: 'right',
    });
  }

  if (minVal < 0 && maxVal > 0) {
    const zeroY = plotY + plotH - ((0 - minVal) / span) * plotH;
    doc.setDrawColor(...COLORS.muted);
    doc.setLineWidth(0.35);
    doc.line(plotX, zeroY, plotX + plotW, zeroY);
  }

  const points = items.map((d, i) => {
    const x = plotX + (i / (items.length - 1)) * plotW;
    const y = plotY + plotH - ((d.value - minVal) / span) * plotH;
    return { x, y, label: sanitizePdfText(d.name) };
  });

  // Series line
  doc.setDrawColor(...COLORS.indigo);
  doc.setLineWidth(0.75);
  for (let i = 1; i < points.length; i += 1) {
    doc.line(points[i - 1].x, points[i - 1].y, points[i].x, points[i].y);
  }

  // Points + X labels
  const labelStep = Math.max(1, Math.ceil(points.length / 6));
  points.forEach((pt, idx) => {
    doc.setFillColor(...COLORS.cyan);
    doc.circle(pt.x, pt.y, 1.1, 'F');
    if (idx % labelStep === 0 || idx === points.length - 1) {
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(...COLORS.muted);
      const shortLbl = pt.label.length > 10 ? pt.label.slice(0, 9) : pt.label;
      doc.text(shortLbl, pt.x, plotY + plotH + 5.5, { align: 'center' });
    }
  });

  cursor.y = startY + boxH + 5;
}

export interface PdfBuildOptions {
  report: ReportRecord;
  dataset?: DatasetRecord;
  analyses?: AnalysisHistoryItem[];
}

export function buildReportPdfDocument(options: PdfBuildOptions): jsPDF {
  const { report, dataset } = options;
  const analyses = (options.analyses ?? [])
    .filter((a) => !a.messages.some((m) => m.isSamplePreview))
    .slice(0, 3);

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const cursor: Cursor = { doc, y: 0 };

  // 1. Executive Header Banner
  doc.setFillColor(...COLORS.navy);
  doc.rect(0, 0, PAGE_W, 42, 'F');
  doc.setFillColor(...COLORS.indigo);
  doc.rect(0, 40.5, PAGE_W, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(129, 140, 248);
  doc.text('DATAPILOT AI  |  CONVERSATIONAL BI WORKSPACE', MARGIN_X, 12);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(...COLORS.white);
  const titleLines = doc.splitTextToSize(sanitizePdfText(report.title), CONTENT_W - 28) as string[];
  doc.text(titleLines.slice(0, 2), MARGIN_X, 21);

  const sourceLabel =
    report.isSamplePreview || report.source === 'sample'
      ? 'Sample Preview'
      : report.source === 'gemini'
        ? 'AI Generated Report'
        : 'Computed Snapshot';
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.8);
  doc.setTextColor(203, 213, 225);
  doc.text(
    sanitizePdfText(`Dataset: ${report.datasetName}   |   Generated: ${report.generatedLabel}   |   ${sourceLabel}`),
    MARGIN_X,
    35.5,
  );

  cursor.y = 50;

  if (report.isSamplePreview) {
    doc.setFillColor(...COLORS.warningLight);
    doc.setDrawColor(...COLORS.warning);
    doc.roundedRect(MARGIN_X, cursor.y, CONTENT_W, 11, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(146, 64, 14);
    doc.text(
      'Illustrative sample report. Generate a Snapshot or AI Report for live dataset metrics.',
      MARGIN_X + 4,
      cursor.y + 6.8,
    );
    cursor.y += 16;
  }

  // 2. Executive Summary
  drawSectionHeading(cursor, 'Executive Summary');
  drawWrappedParagraph(cursor, report.executiveSummary, { fontSize: 9.8, lineHeight: 4.9 });
  cursor.y += 4;

  // 3. Key Performance Highlights (3-column KPI grid)
  if (report.highlights.length > 0) {
    const cards = report.highlights.slice(0, 3);
    const gap = 4;
    const cardW = (CONTENT_W - gap * (cards.length - 1)) / cards.length;
    const cardH = 24;
    ensureSpace(cursor, cardH + 6);

    cards.forEach((h, i) => {
      const cx = MARGIN_X + i * (cardW + gap);
      doc.setFillColor(...COLORS.cardBg);
      doc.setDrawColor(...COLORS.border);
      doc.roundedRect(cx, cursor.y, cardW, cardH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(...COLORS.muted);
      doc.text(sanitizePdfText(h.label).slice(0, 26), cx + 3.5, cursor.y + 6);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(...COLORS.navy);
      doc.text(sanitizePdfText(h.value).slice(0, 18), cx + 3.5, cursor.y + 13.5);

      if (h.context) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.4);
        doc.setTextColor(...COLORS.muted);
        doc.text(sanitizePdfText(h.context).slice(0, 30), cx + 3.5, cursor.y + 19.5);
      }
    });
    cursor.y += cardH + 8;
  }

  // 4. Dataset Profile & Visualizations (real computed charts from dataset)
  if (dataset && dataset.rows.length > 0) {
    const analytics = computeDatasetAnalytics(dataset);
    const primaryMetric = analytics.salesCol ?? 'Value';
    const primaryIsPercent = /pct|percent|rate|ratio|margin(?!_?usd)|conversion|change_?%|growth|return|yield|roi/i.test(
      primaryMetric,
    );
    const primaryPrefix = !primaryIsPercent && isCurrencyLikeColumn(analytics.salesCol ?? '') ? '$' : '';
    const primarySuffix = primaryIsPercent ? '%' : '';

    drawSectionHeading(cursor, `Dataset Overview & Visualizations (${dataset.name})`, COLORS.cyan);

    // Compact profile strip
    ensureSpace(cursor, 16);
    doc.setFillColor(...COLORS.indigoLight);
    doc.setDrawColor(...COLORS.border);
    doc.roundedRect(MARGIN_X, cursor.y, CONTENT_W, 12, 2, 2, 'FD');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLORS.navy);
    doc.text(
      sanitizePdfText(
        `Rows: ${dataset.displayRowCount.toLocaleString()} (${dataset.rows.length.toLocaleString()} indexed)   |   Columns: ${dataset.columns.length}   |   Missing Cells: ${dataset.missingCells}   |   Duplicates: ${dataset.duplicateRows}`,
      ),
      MARGIN_X + 4,
      cursor.y + 7.4,
    );
    cursor.y += 17;

    if (analytics.salesByCategory.length > 0) {
      drawHorizontalBarChart(cursor, {
        title: `${primaryMetric} by ${analytics.categoryCol ?? 'Group'}`,
        subtitle: `${analytics.filteredRowCount.toLocaleString()} rows`,
        data: analytics.salesByCategory,
        valuePrefix: primaryPrefix,
        valueSuffix: primarySuffix,
      });
    }

    if (analytics.monthlyTrend.length >= 2) {
      drawLineChart(cursor, {
        title: `${primaryMetric} Trend${analytics.monthCol ? ` by ${analytics.monthCol}` : ''}`,
        subtitle: `${analytics.monthlyTrend.length} periods`,
        data: analytics.monthlyTrend,
        valuePrefix: primaryPrefix,
        valueSuffix: primarySuffix,
      });
    }

    if (analytics.productPerformance.length > 0 && analytics.productCol !== analytics.categoryCol) {
      drawHorizontalBarChart(cursor, {
        title: `Top ${analytics.productCol ?? 'Items'} by ${primaryMetric}`,
        subtitle: `Top ${Math.min(8, analytics.productPerformance.length)}`,
        data: analytics.productPerformance,
        valuePrefix: primaryPrefix,
        valueSuffix: primarySuffix,
      });
    }

    // Schema summary table (top 8 columns)
    if (dataset.columns.length > 0) {
      const schemaCols = dataset.columns.slice(0, 8);
      const tableH = 8 + schemaCols.length * 6;
      ensureSpace(cursor, tableH + 6);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...COLORS.navy);
      doc.text('Schema Summary', MARGIN_X, cursor.y);
      cursor.y += 4;

      doc.setFillColor(...COLORS.navy);
      doc.rect(MARGIN_X, cursor.y, CONTENT_W, 6.5, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(...COLORS.white);
      doc.text('Column', MARGIN_X + 3, cursor.y + 4.4);
      doc.text('Kind', MARGIN_X + 76, cursor.y + 4.4);
      doc.text('Type', MARGIN_X + 102, cursor.y + 4.4);
      doc.text('Unique', MARGIN_X + 138, cursor.y + 4.4);
      doc.text('Missing', MARGIN_X + CONTENT_W - 4, cursor.y + 4.4, { align: 'right' });
      cursor.y += 6.5;

      schemaCols.forEach((col, i) => {
        if (i % 2 === 0) {
          doc.setFillColor(...COLORS.cardBg);
          doc.rect(MARGIN_X, cursor.y, CONTENT_W, 5.8, 'F');
        }
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.8);
        doc.setTextColor(...COLORS.slate);
        doc.text(sanitizePdfText(col.name).slice(0, 32), MARGIN_X + 3, cursor.y + 4);
        doc.text(col.kind, MARGIN_X + 76, cursor.y + 4);
        doc.text(sanitizePdfText(col.dtype).slice(0, 14), MARGIN_X + 102, cursor.y + 4);
        doc.text(String(col.uniqueCount), MARGIN_X + 138, cursor.y + 4);
        doc.text(`${col.missing} (${col.nullPct ?? 0}%)`, MARGIN_X + CONTENT_W - 4, cursor.y + 4, { align: 'right' });
        cursor.y += 5.8;
      });
      cursor.y += 6;
    }
  }

  // 5. Verified AI Analyst Insights & Charts (from live sessions on this dataset)
  if (analyses.length > 0) {
    drawSectionHeading(cursor, 'Verified AI Analyst Sessions', COLORS.indigo);
    for (const item of analyses) {
      const assistant = [...item.messages].reverse().find((m) => m.role === 'assistant' && m.structured);
      const structured = assistant?.structured;
      if (!structured) continue;

      ensureSpace(cursor, 24);
      doc.setFillColor(...COLORS.indigoLight);
      doc.setDrawColor(...COLORS.border);
      doc.roundedRect(MARGIN_X, cursor.y, CONTENT_W, 10, 1.5, 1.5, 'FD');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(...COLORS.navy);
      doc.text(sanitizePdfText(`Q: ${item.question}`).slice(0, 82), MARGIN_X + 3.5, cursor.y + 6.4);
      cursor.y += 13;

      if (structured.verification) {
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.8);
        doc.setTextColor(...COLORS.success);
        doc.text(
          sanitizePdfText(
            `${structured.verification.status}  |  Operation: ${structured.verification.operation}  |  Rows: ${structured.verification.rowsEvaluated.toLocaleString()}`,
          ),
          MARGIN_X,
          cursor.y,
        );
        cursor.y += 5;
      }

      drawWrappedParagraph(cursor, structured.summary, { fontSize: 9, lineHeight: 4.4 });
      cursor.y += 1.5;

      if (structured.insights && structured.insights.length > 0) {
        for (const insight of structured.insights.slice(0, 3)) {
          drawWrappedParagraph(cursor, `-  ${insight}`, { fontSize: 8.6, lineHeight: 4.2, indent: 2 });
        }
        cursor.y += 2;
      }

      if (structured.primaryChart && structured.primaryChart.data.length > 0) {
        if (structured.primaryChart.type === 'line') {
          drawLineChart(cursor, {
            title: structured.primaryChart.title,
            subtitle: structured.primaryChart.subtitle,
            data: structured.primaryChart.data,
            valuePrefix: structured.primaryChart.valuePrefix,
            valueSuffix: structured.primaryChart.valueSuffix,
          });
        } else {
          drawHorizontalBarChart(cursor, {
            title: structured.primaryChart.title,
            subtitle: structured.primaryChart.subtitle,
            data: structured.primaryChart.data,
            valuePrefix: structured.primaryChart.valuePrefix,
            valueSuffix: structured.primaryChart.valueSuffix,
          });
        }
      }
      cursor.y += 2;
    }
  }

  // 6. Key Findings
  if (report.keyFindings.length > 0) {
    drawSectionHeading(cursor, 'Key Findings');
    for (const finding of report.keyFindings) {
      drawWrappedParagraph(cursor, `-  ${finding}`, { fontSize: 9.3, lineHeight: 4.6, indent: 2 });
      cursor.y += 1;
    }
    cursor.y += 4;
  }

  // 7. Strategic Recommendations
  if (report.recommendations.length > 0) {
    drawSectionHeading(cursor, 'Strategic Recommendations', COLORS.success);
    report.recommendations.forEach((rec, idx) => {
      drawWrappedParagraph(cursor, `${idx + 1}.  ${rec}`, { fontSize: 9.3, lineHeight: 4.6, indent: 2 });
      cursor.y += 1;
    });
    cursor.y += 4;
  }

  // 8. Methodology Box
  ensureSpace(cursor, 20);
  doc.setDrawColor(...COLORS.border);
  doc.setFillColor(...COLORS.cardBg);
  const methLines = doc.splitTextToSize(
    sanitizePdfText(`Methodology: ${report.methodology}`),
    CONTENT_W - 8,
  ) as string[];
  const methH = Math.max(12, methLines.length * 4.5 + 6);
  doc.roundedRect(MARGIN_X, cursor.y, CONTENT_W, methH, 2, 2, 'FD');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.4);
  doc.setTextColor(...COLORS.muted);
  doc.text(methLines, MARGIN_X + 4, cursor.y + 5.5);
  cursor.y += methH + 6;

  // Footer page numbers on every page
  const pageCount = doc.getNumberOfPages();
  for (let p = 1; p <= pageCount; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...COLORS.border);
    doc.setLineWidth(0.25);
    doc.line(MARGIN_X, PAGE_H - 12, PAGE_W - MARGIN_X, PAGE_H - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLORS.muted);
    doc.text(sanitizePdfText(`DataPilot AI  |  ${report.datasetName}`), MARGIN_X, PAGE_H - 7.5);
    doc.text(`Page ${p} of ${pageCount}`, PAGE_W - MARGIN_X, PAGE_H - 7.5, { align: 'right' });
  }

  return doc;
}

export function getReportPdfByteSize(options: PdfBuildOptions): number {
  const doc = buildReportPdfDocument(options);
  return doc.output('arraybuffer').byteLength;
}

export function downloadReportPdf(options: PdfBuildOptions): void {
  const doc = buildReportPdfDocument(options);
  const slug =
    options.report.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'report';
  doc.save(`${slug}.pdf`);
}
