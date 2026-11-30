import fs from 'node:fs';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  buildHarfBuzzVectorPdfFromFonts,
  encodeUtf16BeHex,
  splitScriptRuns,
} from './harfbuzz-pdf.util';

describe('harfbuzz-pdf.util', () => {
  describe('splitScriptRuns', () => {
    it('splits mixed JSON syntax, English, and multi-word Bangla into matching script runs', () => {
      const line = '  "company": "দিশারী সঞ্চয় ও ঋনদান সমবায় সমিতি লিমিটেড",';
      const runs = splitScriptRuns(line);

      expect(runs).toEqual([
        { text: '  "company": "', script: 'latin' },
        { text: 'দিশারী সঞ্চয় ও ঋনদান সমবায় সমিতি লিমিটেড', script: 'bengali' },
        { text: '",', script: 'latin' },
      ]);
    });

    it('keeps ZWNJ/ZWJ joiners inside Bangla runs', () => {
      const line = '"label": "‌প্রিতি এন্টারপ্রাইজ"';
      const runs = splitScriptRuns(line);

      expect(runs).toEqual([
        { text: '"label": "', script: 'latin' },
        { text: '‌প্রিতি এন্টারপ্রাইজ', script: 'bengali' },
        { text: '"', script: 'latin' },
      ]);
    });

    it('returns empty array for empty lines', () => {
      expect(splitScriptRuns('')).toEqual([]);
    });
  });

  describe('encodeUtf16BeHex', () => {
    it('encodes text with FEFF BOM and 4-digit uppercase UTF-16BE hex units', () => {
      expect(encodeUtf16BeHex('A')).toBe('FEFF0041');
      expect(encodeUtf16BeHex('ক')).toBe('FEFF0995');
    });
  });

  describe('buildHarfBuzzVectorPdfFromFonts', () => {
    it('generates a valid multi-page vector PDF with embedded Bangla and Latin fonts', async () => {
      const latinFontBytes = fs.readFileSync(
        path.resolve(process.cwd(), 'public/assets/fonts/NotoSans-Regular.ttf'),
      );
      const bengaliFontBytes = fs.readFileSync(
        path.resolve(process.cwd(), 'public/assets/fonts/NotoSansBengali-Regular.ttf'),
      );

      const sampleRecords = Array.from({ length: 28 }, (_, idx) => ({
        id: idx + 1,
        company: 'বাংলাদেশ ক্ষুদ্র ও কুটির শিল্প করপোরেশন',
        address: 'কাজী বাড়ী, দক্ষিণ খান, ঢাকা-১২৩০',
        note: 'Mirpur’s branch — active',
      }));
      const jsonText = JSON.stringify(sampleRecords, null, 2);

      const pdfBytes = await buildHarfBuzzVectorPdfFromFonts(
        jsonText,
        {
          byteSize: jsonText.length,
          keyCount: 112,
          maxDepth: 3,
          arrayCount: 1,
          objectCount: 28,
          stringCount: 84,
          numberCount: 28,
          booleanCount: 0,
          nullCount: 0,
        },
        { latinFontBytes, bengaliFontBytes },
      );

      const header = new TextDecoder().decode(pdfBytes.slice(0, 5));
      expect(header).toBe('%PDF-');

      const reloaded = await PDFDocument.load(pdfBytes);
      expect(reloaded.getPageCount()).toBeGreaterThan(1);
    });
  });
});
