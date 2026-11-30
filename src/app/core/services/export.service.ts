import { isPlatformBrowser } from '@angular/common';
import { inject, Injectable, PLATFORM_ID } from '@angular/core';
import type { jsPDF } from 'jspdf';
import { JsonStats, JsonValue } from '../models/json-lens.model';
import { triggerHaptic } from '../../shared/utils/haptics.util';
import {
  ensureUtf8Charset,
  formatReportStatsSummary,
  hasNonLatin1Chars,
  jsonToCsv,
} from '../../shared/utils/export.util';
import { buildHarfBuzzVectorPdf } from '../../shared/utils/harfbuzz-pdf.util';

export type PdfExportOutcome = 'downloaded' | 'failed';

const PDF_PAGE_MARGIN = 36;
const PDF_FOOTER_RESERVE = 24;

@Injectable({
  providedIn: 'root',
})
export class ExportService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);

  downloadJson(filename = 'data.json', content: string): boolean {
    return this.downloadFile(filename, content, 'application/json;charset=utf-8');
  }

  downloadTs(filename = 'types.ts', content: string): boolean {
    return this.downloadFile(filename, content, 'text/typescript;charset=utf-8');
  }

  downloadCsv(filename = 'data.csv', json: JsonValue): boolean {
    const csvContent = jsonToCsv(json, true);
    return this.downloadFile(filename, csvContent, 'text/csv;charset=utf-8;');
  }

  async downloadPdf(
    filename = 'jsonlens-report.pdf',
    jsonString: string,
    stats?: JsonStats,
  ): Promise<boolean> {
    const outcome = await this.exportPdf(filename, jsonString, stats);
    return outcome !== 'failed';
  }

  /**
   * Exports a lightweight, selectable, 1-click vector PDF report:
   * - Pure ASCII/Latin-1 payloads download directly via jsPDF vector text.
   * - Multi-script Unicode payloads (e.g. Bangla) are shaped via lazy-loaded
   *   HarfBuzz WASM + Noto TTF fonts into a pdf-lib vector PDF with /ActualText
   *   so all text is crisp, lightweight, and 100% copyable.
   */
  async exportPdf(
    filename = 'jsonlens-report.pdf',
    jsonString: string,
    stats?: JsonStats,
  ): Promise<PdfExportOutcome> {
    if (!this.isBrowser) {
      return 'failed';
    }

    const normalized = jsonString.replace(/\r\n/g, '\n');

    if (hasNonLatin1Chars(normalized)) {
      try {
        const pdfBytes = await buildHarfBuzzVectorPdf(normalized, stats);
        const ok = this.downloadBlob(
          filename,
          new Blob([pdfBytes.slice().buffer], { type: 'application/pdf' }),
        );
        return ok ? 'downloaded' : 'failed';
      } catch (err) {
        console.error('Unicode PDF export failed:', err);
        return 'failed';
      }
    }

    try {
      const { jsPDF: JsPdfCtor } = await import('jspdf');
      const doc = new JsPdfCtor({
        orientation: 'portrait',
        unit: 'pt',
        format: 'a4',
      });

      const pageWidth = doc.internal.pageSize.getWidth();
      const pageHeight = doc.internal.pageSize.getHeight();
      const contentWidth = pageWidth - PDF_PAGE_MARGIN * 2;
      const startY = this.drawPdfHeader(doc, pageWidth, contentWidth, stats);

      this.renderVectorPdfBody(doc, normalized, startY, pageHeight, contentWidth);
      this.drawPdfPageNumbers(doc, pageWidth, pageHeight);

      doc.save(filename);
      return 'downloaded';
    } catch (err) {
      console.error('PDF export failed:', err);
      return 'failed';
    }
  }

  async copyToClipboard(text: string): Promise<boolean> {
    if (!this.isBrowser) {
      return false;
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        triggerHaptic(8);
        return true;
      }
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const success = document.execCommand('copy');
      document.body.removeChild(textArea);
      if (success) {
        triggerHaptic(8);
      }
      return success;
    } catch {
      return false;
    }
  }

  downloadFile(filename: string, content: string, mimeType: string): boolean {
    if (!this.isBrowser) {
      return false;
    }
    const resolvedMime = ensureUtf8Charset(mimeType);
    return this.downloadBlob(filename, new Blob([content], { type: resolvedMime }));
  }

  private downloadBlob(filename: string, blob: Blob): boolean {
    if (!this.isBrowser) {
      return false;
    }
    try {
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      return true;
    } catch {
      return false;
    }
  }

  private drawPdfHeader(
    doc: jsPDF,
    pageWidth: number,
    contentWidth: number,
    stats?: JsonStats,
  ): number {
    doc.setFillColor(15, 23, 42);
    doc.rect(0, 0, pageWidth, 60, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(16);
    doc.setTextColor(248, 250, 252);
    doc.text('JsonLens - Export Report', PDF_PAGE_MARGIN, 36);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(148, 163, 184);
    doc.text(new Date().toUTCString(), pageWidth - PDF_PAGE_MARGIN, 36, { align: 'right' });

    let currentY = 85;
    if (stats) {
      doc.setFillColor(241, 245, 249);
      doc.roundedRect(PDF_PAGE_MARGIN, currentY, contentWidth, 38, 4, 4, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(51, 65, 85);
      doc.text(formatReportStatsSummary(stats), PDF_PAGE_MARGIN + 12, currentY + 23);

      currentY += 55;
    }

    return currentY;
  }

  private renderVectorPdfBody(
    doc: jsPDF,
    text: string,
    startY: number,
    pageHeight: number,
    contentWidth: number,
  ): void {
    doc.setFont('courier', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(30, 41, 59);

    let currentY = startY;
    const splitLines = doc.splitTextToSize(text, contentWidth) as string[];
    const maxY = pageHeight - PDF_PAGE_MARGIN - PDF_FOOTER_RESERVE;

    for (const line of splitLines) {
      if (currentY > maxY) {
        doc.addPage();
        currentY = PDF_PAGE_MARGIN + 10;
      }
      doc.text(line, PDF_PAGE_MARGIN, currentY);
      currentY += 12;
    }
  }

  private drawPdfPageNumbers(doc: jsPDF, pageWidth: number, pageHeight: number): void {
    const pageCount = doc.getNumberOfPages();
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(148, 163, 184);

    for (let page = 1; page <= pageCount; page++) {
      doc.setPage(page);
      doc.text(
        `Page ${page} of ${pageCount}`,
        pageWidth - PDF_PAGE_MARGIN,
        pageHeight - 16,
        { align: 'right' },
      );
    }
  }
}
