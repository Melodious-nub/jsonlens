import { describe, expect, it } from 'vitest';
import { JsonValue } from '../../core/models/json-lens.model';
import {
  UTF8_BOM,
  ensureUtf8Charset,
  escapeCsvCell,
  formatReportStatsSummary,
  hasNonLatin1Chars,
  jsonToCsv,
} from './export.util';

describe('export.util', () => {
  it('should detect non-Latin1 Unicode scripts accurately', () => {
    expect(hasNonLatin1Chars('{"name":"Alice","count":42}')).toBe(false);
    expect(hasNonLatin1Chars('cafe\n\t\r{}[]')).toBe(false);

    // Bangla, Arabic, Devanagari, CJK, Cyrillic, Smart Quotes, Emoji
    expect(hasNonLatin1Chars('আদিরাজবাড়ী গাডেন সিটি')).toBe(true);
    expect(hasNonLatin1Chars('مرحبا بالعالم')).toBe(true);
    expect(hasNonLatin1Chars('नमस्ते दुनिया')).toBe(true);
    expect(hasNonLatin1Chars('東京・서울')).toBe(true);
    expect(hasNonLatin1Chars('Привет мир')).toBe(true);
    expect(hasNonLatin1Chars("Mirpur’s")).toBe(true);
    expect(hasNonLatin1Chars('🚀')).toBe(true);
  });

  it('should ensure charset=utf-8 on text and JSON MIME types', () => {
    expect(ensureUtf8Charset('application/json')).toBe('application/json;charset=utf-8');
    expect(ensureUtf8Charset('text/plain')).toBe('text/plain;charset=utf-8');
    expect(ensureUtf8Charset('text/csv;charset=utf-8;')).toBe('text/csv;charset=utf-8;');
    expect(ensureUtf8Charset('image/png')).toBe('image/png');
  });

  it('should escape CSV cells including commas, quotes, CR and LF', () => {
    expect(escapeCsvCell('রহমতপুর বাজার')).toBe('রহমতপুর বাজার');
    expect(escapeCsvCell('থানা : গাংনী, জেলা : মেহেরপুর')).toBe('"থানা : গাংনী, জেলা : মেহেরপুর"');
    expect(escapeCsvCell('line1\rline2')).toBe('"line1\rline2"');
    expect(escapeCsvCell('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvCell(null)).toBe('');
    expect(escapeCsvCell(0)).toBe('0');
    expect(escapeCsvCell(false)).toBe('false');
  });

  it('should convert Bangla and mixed JSON arrays to UTF-8 BOM CSV faithfully', () => {
    const leadsSample: JsonValue = [
      {
        company: 'আদিরাজবাড়ী গাডেন সিটি',
        name: 'মোঃ রহমত আলী',
        address: 'কাজী বাড়ী, দক্ষিণ খান,ঢাকা-১২৩০',
      },
      {
        company: '‌প্রিতি সমবায় স‌মি‌তি',
        name: 'Jitu Roy',
        address: "Mirpur’s",
        extraNote: 'Row1\r\nRow2',
      },
    ];

    const csv = jsonToCsv(leadsSample, true);
    expect(csv.startsWith(UTF8_BOM)).toBe(true);

    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('company,name,address,extraNote');
    expect(lines[1]).toBe('আদিরাজবাড়ী গাডেন সিটি,মোঃ রহমত আলী,"কাজী বাড়ী, দক্ষিণ খান,ঢাকা-১২৩০",');
    expect(lines[2]).toContain('‌প্রিতি সমবায় স‌মি‌তি,Jitu Roy,Mirpur’s,"Row1');
  });

  it('should handle primitive falsy JSON values cleanly in CSV', () => {
    expect(jsonToCsv(0, false)).toBe('value\r\n0');
    expect(jsonToCsv(false, false)).toBe('value\r\nfalse');
    expect(jsonToCsv(null, true)).toBe('');
  });

  it('should format report stats summary text consistently', () => {
    const summary = formatReportStatsSummary({
      byteSize: 2048,
      keyCount: 5,
      maxDepth: 2,
      arrayCount: 1,
      objectCount: 2,
      stringCount: 3,
      numberCount: 2,
      booleanCount: 0,
      nullCount: 0,
    });
    expect(summary).toContain('Size: 2.00 KB');
    expect(summary).toContain('Keys: 5');
    expect(summary).toContain('Depth: 2');
  });
});
