import { JsonStats, JsonValue } from '../../core/models/json-lens.model';
import { flattenJsonObject } from './json-tree.util';

export const UTF8_BOM = '\uFEFF';

const NON_LATIN1_PATTERN = /[^\u0000-\u00FF]/;
const CSV_NEEDS_QUOTES_PATTERN = /[,"\r\n]/;

/**
 * Ensures text-based MIME types declare UTF-8 charset explicitly.
 */
export function ensureUtf8Charset(mimeType: string): string {
  if (!mimeType || mimeType.toLowerCase().includes('charset=')) {
    return mimeType;
  }
  const lower = mimeType.toLowerCase();
  if (lower.startsWith('text/') || lower === 'application/json' || lower.endsWith('+json')) {
    return mimeType.endsWith(';') ? `${mimeType}charset=utf-8` : `${mimeType};charset=utf-8`;
  }
  return mimeType;
}

/**
 * Detects characters outside standard PDF WinAnsi / Latin-1 (e.g., Bangla, Arabic,
 * Devanagari, CJK, Cyrillic, smart punctuation, and Emoji).
 */
export function hasNonLatin1Chars(text: string): boolean {
  return NON_LATIN1_PATTERN.test(text);
}

/**
 * Formats summary statistics for PDF report headers.
 */
export function formatReportStatsSummary(stats: JsonStats): string {
  return `Size: ${(stats.byteSize / 1024).toFixed(2)} KB   |   Keys: ${stats.keyCount}   |   Depth: ${stats.maxDepth}   |   Objects: ${stats.objectCount}   |   Arrays: ${stats.arrayCount}`;
}

/**
 * Escapes a single cell value according to RFC 4180 CSV rules.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  const str = typeof value === 'object' ? JSON.stringify(value) : String(value);
  if (CSV_NEEDS_QUOTES_PATTERN.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Converts a parsed JSON payload into RFC 4180 CSV with an optional UTF-8 BOM
 * so spreadsheet applications (Excel, LibreOffice, Google Sheets) render Bangla
 * and other multi-script Unicode characters accurately.
 */
export function jsonToCsv(json: JsonValue, includeBom = true): string {
  if (json === null) {
    return '';
  }

  let items: Record<string, unknown>[] = [];

  if (Array.isArray(json)) {
    items = json.map((item) => {
      if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
        return flattenJsonObject(item);
      }
      return { value: item };
    });
  } else if (typeof json === 'object') {
    items = [flattenJsonObject(json)];
  } else {
    items = [{ value: json }];
  }

  if (items.length === 0) {
    return '';
  }

  const headerSet = new Set<string>();
  for (const obj of items) {
    for (const key of Object.keys(obj)) {
      headerSet.add(key);
    }
  }
  const headers = Array.from(headerSet);

  const csvRows: string[] = [headers.map(escapeCsvCell).join(',')];
  for (const item of items) {
    const row = headers.map((header) => escapeCsvCell(item[header]));
    csvRows.push(row.join(','));
  }

  const body = csvRows.join('\r\n');
  return includeBom ? `${UTF8_BOM}${body}` : body;
}
