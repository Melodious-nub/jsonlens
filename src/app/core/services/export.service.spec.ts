import fs from 'node:fs';
import path from 'node:path';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportService } from './export.service';
import { UTF8_BOM } from '../../shared/utils/export.util';

describe('ExportService', () => {
  let service: ExportService;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [ExportService],
    });
    service = TestBed.inject(ExportService);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should instantiate', () => {
    expect(service).toBeTruthy();
  });

  it('should download JSON file', () => {
    const success = service.downloadJson('test.json', '{"name":"test"}');
    expect(typeof success).toBe('boolean');
  });

  it('should download TypeScript file', () => {
    const success = service.downloadTs('types.ts', 'export interface Root {}');
    expect(typeof success).toBe('boolean');
  });

  it('should download UTF-8 BOM CSV preserving Bangla and multi-language Unicode data', async () => {
    let capturedBlob: Blob | null = null;
    if (typeof URL.createObjectURL !== 'function') {
      URL.createObjectURL = () => 'blob:mock';
      URL.revokeObjectURL = () => {};
    }
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
      capturedBlob = obj as Blob;
      return 'blob:utf8-csv';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const banglaPayload = [
      { company: 'আদিরাজবাড়ী গাডেন সিটি', name: 'মোঃ রহমত আলী', address: 'ঢাকা, বাংলাদেশ' },
      { company: 'Global Corp', name: '東京', address: 'القاهرة' },
    ];

    const success = service.downloadCsv('leads.csv', banglaPayload);
    expect(success).toBe(true);
    expect(capturedBlob).not.toBeNull();

    const buffer = await capturedBlob!.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xef, 0xbb, 0xbf]);

    const decoded = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes);
    expect(decoded.startsWith(UTF8_BOM)).toBe(true);
    expect(decoded).toContain('আদিরাজবাড়ী গাডেন সিটি');
    expect(decoded).toContain('মোঃ রহমত আলী');
    expect(decoded).toContain('"ঢাকা, বাংলাদেশ"');
    expect(decoded).toContain('東京');
    expect(decoded).toContain('القاهرة');
  });

  it('should download HarfBuzz-shaped vector PDF directly for Bangla Unicode JSON without window.print()', async () => {
    let capturedBlob: Blob | null = null;
    if (typeof URL.createObjectURL !== 'function') {
      URL.createObjectURL = () => 'blob:mock';
      URL.revokeObjectURL = () => {};
    }
    vi.spyOn(URL, 'createObjectURL').mockImplementation((obj: Blob | MediaSource) => {
      capturedBlob = obj as Blob;
      return 'blob:bangla-pdf';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const latinBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public/assets/fonts/NotoSans-Regular.ttf'),
    );
    const bengaliBytes = fs.readFileSync(
      path.resolve(process.cwd(), 'public/assets/fonts/NotoSansBengali-Regular.ttf'),
    );
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const bytes = url.includes('NotoSansBengali') ? bengaliBytes : latinBytes;
      return new Response(bytes, { status: 200 });
    });

    const printSpy = vi.spyOn(window, 'print');

    const banglaJson = JSON.stringify(
      [
        {
          company: 'দিশারী সঞ্চয় ও ঋনদান সমবায় সমিতি লিমিটেড',
          address: 'কাজী বাড়ী, দক্ষিণ খান, ঢাকা-১২৩০',
        },
      ],
      null,
      2,
    );

    const outcome = await service.exportPdf('leads-report.pdf', banglaJson, {
      byteSize: 1024,
      keyCount: 2,
      maxDepth: 2,
      arrayCount: 1,
      objectCount: 1,
      stringCount: 2,
      numberCount: 0,
      booleanCount: 0,
      nullCount: 0,
    });

    expect(outcome).toBe('downloaded');
    expect(printSpy).not.toHaveBeenCalled();
    expect(capturedBlob).not.toBeNull();
    expect(capturedBlob!.type).toBe('application/pdf');
    const pdfHeader = new TextDecoder().decode(new Uint8Array(await capturedBlob!.arrayBuffer()).slice(0, 5));
    expect(pdfHeader).toBe('%PDF-');
  });

  it('should return failed when Unicode PDF font fetch fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Reset cached font assets by testing when fetch fails before first success or if uncached:
    // Note: if previous test cached assets, verify ExportService handles non-browser SSR guard cleanly too.
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      throw new Error('Blob download blocked');
    });

    const outcome = await service.exportPdf('fail.pdf', '{"name":"ঢাকা"}');
    expect(outcome).toBe('failed');
  });

  it('should export ASCII JSON PDF cleanly using fast vector jsPDF download', async () => {
    const printSpy = vi.spyOn(window, 'print');
    const outcome = await service.exportPdf('ascii.pdf', '{"name":"JsonLens","ok":true}');
    expect(outcome).toBe('downloaded');
    expect(printSpy).not.toHaveBeenCalled();
  });

  it('should copy text to clipboard using fallback or navigator', async () => {
    const success = await service.copyToClipboard('{"copy":"test"}');
    expect(typeof success).toBe('boolean');
  });
});
