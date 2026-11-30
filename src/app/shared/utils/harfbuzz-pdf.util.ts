import type * as HarfBuzzModule from 'harfbuzzjs';
import type { PDFDocument, PDFFont, PDFName, PDFPage } from 'pdf-lib';
import { JsonStats } from '../../core/models/json-lens.model';
import { formatReportStatsSummary } from './export.util';

export type ScriptKind = 'bengali' | 'latin';

export interface ScriptRun {
  text: string;
  script: ScriptKind;
}

export interface HarfBuzzFontPair {
  latinFontBytes: ArrayBuffer | Uint8Array;
  bengaliFontBytes: ArrayBuffer | Uint8Array;
}

interface ShapedGlyph {
  gid: number;
  xAdvance: number;
  xOffset: number;
  yOffset: number;
}

type FontkitInstance = Parameters<PDFDocument['registerFontkit']>[0];

interface LoadedHarfBuzzAssets {
  pdfLib: typeof import('pdf-lib');
  fontkit: FontkitInstance;
  hb: typeof HarfBuzzModule;
  latinBytes: Uint8Array;
  bengaliBytes: Uint8Array;
  latinHbFont: HarfBuzzModule.Font;
  bengaliHbFont: HarfBuzzModule.Font;
}

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const PDF_MARGIN = 36;
const PDF_FOOTER_RESERVE = 24;
const CONTENT_WIDTH = A4_WIDTH - PDF_MARGIN * 2;
const BODY_FONT_SIZE = 8.5;
const BODY_LINE_HEIGHT = 12;
const UPM_FALLBACK = 1000;

const LATIN_FONT_URL = '/assets/fonts/NotoSans-Regular.ttf';
const BENGALI_FONT_URL = '/assets/fonts/NotoSansBengali-Regular.ttf';

// Matches contiguous Bangla script codepoints (including ZWNJ/ZWJ joiners and
// spaces between Bangla words so multi-word Bangla phrases stay a single run).
const BENGALI_RUN_REGEX = /[\u0980-\u09FF\u200C\u200D]+(?:[ \t]+[\u0980-\u09FF\u200C\u200D]+)*/g;

let cachedAssetsPromise: Promise<LoadedHarfBuzzAssets> | null = null;

/**
 * Splits a single line of text into contiguous Bengali and Latin/other runs so
 * each script is shaped by the matching OpenType font.
 */
export function splitScriptRuns(line: string): ScriptRun[] {
  if (!line) {
    return [];
  }

  const runs: ScriptRun[] = [];
  let lastIndex = 0;

  BENGALI_RUN_REGEX.lastIndex = 0;
  let match = BENGALI_RUN_REGEX.exec(line);
  while (match !== null) {
    if (match.index > lastIndex) {
      runs.push({
        text: line.slice(lastIndex, match.index),
        script: 'latin',
      });
    }
    runs.push({
      text: match[0],
      script: 'bengali',
    });
    lastIndex = match.index + match[0].length;
    match = BENGALI_RUN_REGEX.exec(line);
  }

  if (lastIndex < line.length) {
    runs.push({
      text: line.slice(lastIndex),
      script: 'latin',
    });
  }

  return runs;
}

/**
 * Encodes a string as uppercase UTF-16BE hex with BOM (`FEFF`) for PDF
 * `/ActualText` marked-content spans so shaped ligatures copy cleanly.
 */
export function encodeUtf16BeHex(text: string): string {
  let hex = 'FEFF';
  for (let i = 0; i < text.length; i++) {
    hex += text.charCodeAt(i).toString(16).toUpperCase().padStart(4, '0');
  }
  return hex;
}

function toUint8Array(data: ArrayBuffer | Uint8Array): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data);
}

async function fetchFontBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Failed to load font asset ${url} (${response.status})`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

function resolveFontkit(mod: unknown): FontkitInstance {
  const withDefault = mod as { default?: FontkitInstance };
  return withDefault.default ?? (mod as FontkitInstance);
}

async function loadBrowserHarfBuzzAssets(): Promise<LoadedHarfBuzzAssets> {
  if (!cachedAssetsPromise) {
    cachedAssetsPromise = (async () => {
      const [pdfLib, fontkitMod, hb, latinBytes, bengaliBytes] = await Promise.all([
        import('pdf-lib'),
        import('@pdf-lib/fontkit'),
        import('harfbuzzjs'),
        fetchFontBytes(LATIN_FONT_URL),
        fetchFontBytes(BENGALI_FONT_URL),
      ]);

      const fontkit = resolveFontkit(fontkitMod);
      const latinBlob = new hb.Blob(latinBytes);
      const latinFace = new hb.Face(latinBlob);
      const latinHbFont = new hb.Font(latinFace);

      const bengaliBlob = new hb.Blob(bengaliBytes);
      const bengaliFace = new hb.Face(bengaliBlob);
      const bengaliHbFont = new hb.Font(bengaliFace);

      return {
        pdfLib,
        fontkit,
        hb,
        latinBytes,
        bengaliBytes,
        latinHbFont,
        bengaliHbFont,
      };
    })().catch((err) => {
      cachedAssetsPromise = null;
      throw err;
    });
  }
  return cachedAssetsPromise;
}

function shapeTextRun(
  hb: typeof HarfBuzzModule,
  hbBuffer: HarfBuzzModule.Buffer,
  hbFont: HarfBuzzModule.Font,
  text: string,
): ShapedGlyph[] {
  hbBuffer.clearContents();
  hbBuffer.addText(text);
  hbBuffer.guessSegmentProperties();
  hb.shape(hbFont, hbBuffer);

  const raw = hbBuffer.getGlyphInfosAndPositions();
  const glyphs: ShapedGlyph[] = new Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    glyphs[i] = {
      gid: item.codepoint,
      xAdvance: item.xAdvance ?? 0,
      xOffset: item.xOffset ?? 0,
      yOffset: item.yOffset ?? 0,
    };
  }
  return glyphs;
}

function measureRunWidth(
  hb: typeof HarfBuzzModule,
  hbBuffer: HarfBuzzModule.Buffer,
  latinHbFont: HarfBuzzModule.Font,
  bengaliHbFont: HarfBuzzModule.Font,
  text: string,
  fontSize: number,
): number {
  const runs = splitScriptRuns(text);
  const scale = fontSize / UPM_FALLBACK;
  let total = 0;

  for (const run of runs) {
    const font = run.script === 'bengali' ? bengaliHbFont : latinHbFont;
    const glyphs = shapeTextRun(hb, hbBuffer, font, run.text);
    for (const g of glyphs) {
      total += g.xAdvance * scale;
    }
  }
  return total;
}

function segmentGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter('bn', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

function wrapLineToWidth(
  hb: typeof HarfBuzzModule,
  hbBuffer: HarfBuzzModule.Buffer,
  latinHbFont: HarfBuzzModule.Font,
  bengaliHbFont: HarfBuzzModule.Font,
  line: string,
  maxWidth: number,
  fontSize: number,
): string[] {
  if (!line) {
    return [''];
  }
  if (measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, line, fontSize) <= maxWidth) {
    return [line];
  }

  const wrapped: string[] = [];
  const tokens = line.split(/( +)/);
  let current = '';

  for (const token of tokens) {
    if (!token) {
      continue;
    }
    const candidate = current + token;
    if (measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, candidate, fontSize) <= maxWidth) {
      current = candidate;
      continue;
    }

    if (current.length > 0) {
      wrapped.push(current);
      current = '';
    }

    if (measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, token, fontSize) <= maxWidth) {
      current = token;
      continue;
    }

    // Token itself exceeds maxWidth (e.g. long URL or unspaced string): break by grapheme.
    const graphemes = segmentGraphemes(token);
    let chunk = '';
    for (const g of graphemes) {
      const next = chunk + g;
      if (
        chunk.length > 0 &&
        measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, next, fontSize) > maxWidth
      ) {
        wrapped.push(chunk);
        chunk = g;
      } else {
        chunk = next;
      }
    }
    current = chunk;
  }

  if (current.length > 0) {
    wrapped.push(current);
  }

  return wrapped.length > 0 ? wrapped : [''];
}

function drawShapedLine(
  pdfLib: typeof import('pdf-lib'),
  doc: PDFDocument,
  page: PDFPage,
  hb: typeof HarfBuzzModule,
  hbBuffer: HarfBuzzModule.Buffer,
  latinHbFont: HarfBuzzModule.Font,
  bengaliHbFont: HarfBuzzModule.Font,
  latinPdfKey: PDFName,
  bengaliPdfKey: PDFName,
  text: string,
  startX: number,
  baselineY: number,
  fontSize: number,
  colorRgb: [number, number, number],
): number {
  const runs = splitScriptRuns(text);
  if (runs.length === 0) {
    return startX;
  }

  const {
    PDFName,
    PDFHexString,
    PDFOperator,
    PDFOperatorNames,
    pushGraphicsState,
    popGraphicsState,
    beginText,
    endText,
    setFontAndSize,
    setTextMatrix,
    setFillingRgbColor,
  } = pdfLib;

  const scale = fontSize / UPM_FALLBACK;
  let cursorX = startX;

  const ops = [
    pushGraphicsState(),
    setFillingRgbColor(colorRgb[0], colorRgb[1], colorRgb[2]),
  ];

  for (const run of runs) {
    const isBengali = run.script === 'bengali';
    const hbFont = isBengali ? bengaliHbFont : latinHbFont;
    const pdfFontKey = isBengali ? bengaliPdfKey : latinPdfKey;
    const glyphs = shapeTextRun(hb, hbBuffer, hbFont, run.text);

    if (glyphs.length === 0) {
      continue;
    }

    const actualTextDict = doc.context.obj({
      ActualText: PDFHexString.of(encodeUtf16BeHex(run.text)),
    }) as unknown as NonNullable<Parameters<typeof PDFOperator.of>[1]>[number];

    ops.push(
      PDFOperator.of(PDFOperatorNames.BeginMarkedContentSequence, [
        PDFName.of('Span'),
        actualTextDict,
      ]),
      beginText(),
      setFontAndSize(pdfFontKey, fontSize),
    );

    for (const glyph of glyphs) {
      const gx = Number((cursorX + glyph.xOffset * scale).toFixed(2));
      const gy = Number((baselineY + glyph.yOffset * scale).toFixed(2));
      const gidHex = glyph.gid.toString(16).toUpperCase().padStart(4, '0');
      ops.push(setTextMatrix(1, 0, 0, 1, gx, gy));
      ops.push(PDFOperator.of(PDFOperatorNames.ShowText, [PDFHexString.of(gidHex)]));
      cursorX += glyph.xAdvance * scale;
    }

    ops.push(endText(), PDFOperator.of(PDFOperatorNames.EndMarkedContent, []));
  }

  ops.push(popGraphicsState());
  page.pushOperators(...ops);
  return cursorX;
}

function ensurePageFonts(
  page: PDFPage,
  latinFont: PDFFont,
  bengaliFont: PDFFont,
): { latinKey: PDFName; bengaliKey: PDFName } {
  return {
    latinKey: page.node.newFontDictionary('NotoLat', latinFont.ref),
    bengaliKey: page.node.newFontDictionary('NotoBn', bengaliFont.ref),
  };
}

/**
 * Core PDF builder accepting pre-loaded font bytes so both browser lazy-loading
 * and Node/Vitest unit tests share the exact same HarfBuzz + pdf-lib pipeline.
 */
export async function buildHarfBuzzVectorPdfFromFonts(
  jsonString: string,
  stats: JsonStats | undefined,
  fonts: HarfBuzzFontPair,
  deps?: {
    pdfLib?: typeof import('pdf-lib');
    fontkit?: FontkitInstance;
    hb?: typeof HarfBuzzModule;
    latinHbFont?: HarfBuzzModule.Font;
    bengaliHbFont?: HarfBuzzModule.Font;
  },
): Promise<Uint8Array> {
  const pdfLib = deps?.pdfLib ?? (await import('pdf-lib'));
  const fontkit = deps?.fontkit ?? resolveFontkit(await import('@pdf-lib/fontkit'));
  const hb = deps?.hb ?? (await import('harfbuzzjs'));

  const latinBytes = toUint8Array(fonts.latinFontBytes);
  const bengaliBytes = toUint8Array(fonts.bengaliFontBytes);

  const ownsHbFonts = !deps?.latinHbFont || !deps?.bengaliHbFont;
  const latinHbFont =
    deps?.latinHbFont ?? new hb.Font(new hb.Face(new hb.Blob(latinBytes)));
  const bengaliHbFont =
    deps?.bengaliHbFont ?? new hb.Font(new hb.Face(new hb.Blob(bengaliBytes)));

  const hbBuffer = new hb.Buffer();

  try {
    const doc = await pdfLib.PDFDocument.create();
    doc.registerFontkit(fontkit);

    // subset: false preserves exact TTF glyph IDs so HarfBuzz GIDs match 1:1.
    const latinPdfFont = await doc.embedFont(latinBytes, { subset: false });
    const bengaliPdfFont = await doc.embedFont(bengaliBytes, { subset: false });

    const { rgb } = pdfLib;
    const pages: Array<{ page: PDFPage; latinKey: PDFName }> = [];

    let page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
    let { latinKey, bengaliKey } = ensurePageFonts(page, latinPdfFont, bengaliPdfFont);
    pages.push({ page, latinKey });

    // Header banner (matches jsPDF layout)
    page.drawRectangle({
      x: 0,
      y: A4_HEIGHT - 60,
      width: A4_WIDTH,
      height: 60,
      color: rgb(15 / 255, 23 / 255, 42 / 255),
    });

    drawShapedLine(
      pdfLib,
      doc,
      page,
      hb,
      hbBuffer,
      latinHbFont,
      bengaliHbFont,
      latinKey,
      bengaliKey,
      'JsonLens - Export Report',
      PDF_MARGIN,
      A4_HEIGHT - 36,
      16,
      [248 / 255, 250 / 255, 252 / 255],
    );

    const timestamp = new Date().toUTCString();
    const tsWidth = measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, timestamp, 9);
    drawShapedLine(
      pdfLib,
      doc,
      page,
      hb,
      hbBuffer,
      latinHbFont,
      bengaliHbFont,
      latinKey,
      bengaliKey,
      timestamp,
      A4_WIDTH - PDF_MARGIN - tsWidth,
      A4_HEIGHT - 36,
      9,
      [148 / 255, 163 / 255, 184 / 255],
    );

    let cursorY = A4_HEIGHT - 85;
    if (stats) {
      page.drawRectangle({
        x: PDF_MARGIN,
        y: cursorY - 38,
        width: CONTENT_WIDTH,
        height: 38,
        color: rgb(241 / 255, 245 / 255, 249 / 255),
      });
      drawShapedLine(
        pdfLib,
        doc,
        page,
        hb,
        hbBuffer,
        latinHbFont,
        bengaliHbFont,
        latinKey,
        bengaliKey,
        formatReportStatsSummary(stats),
        PDF_MARGIN + 12,
        cursorY - 23,
        9,
        [51 / 255, 65 / 255, 85 / 255],
      );
      cursorY -= 55;
    }

    const minY = PDF_MARGIN + PDF_FOOTER_RESERVE;
    const rawLines = jsonString.replace(/\r\n/g, '\n').split('\n');
    const bodyColor: [number, number, number] = [30 / 255, 41 / 255, 59 / 255];

    for (const rawLine of rawLines) {
      const wrappedLines = wrapLineToWidth(
        hb,
        hbBuffer,
        latinHbFont,
        bengaliHbFont,
        rawLine,
        CONTENT_WIDTH,
        BODY_FONT_SIZE,
      );

      for (const line of wrappedLines) {
        if (cursorY < minY) {
          page = doc.addPage([A4_WIDTH, A4_HEIGHT]);
          ({ latinKey, bengaliKey } = ensurePageFonts(page, latinPdfFont, bengaliPdfFont));
          pages.push({ page, latinKey });
          cursorY = A4_HEIGHT - PDF_MARGIN - 10;
        }

        if (line.length > 0) {
          drawShapedLine(
            pdfLib,
            doc,
            page,
            hb,
            hbBuffer,
            latinHbFont,
            bengaliHbFont,
            latinKey,
            bengaliKey,
            line,
            PDF_MARGIN,
            cursorY,
            BODY_FONT_SIZE,
            bodyColor,
          );
        }
        cursorY -= BODY_LINE_HEIGHT;
      }
    }

    // Page footers ("Page X of Y")
    const totalPages = pages.length;
    const footerColor: [number, number, number] = [148 / 255, 163 / 255, 184 / 255];
    for (let i = 0; i < totalPages; i++) {
      const label = `Page ${i + 1} of ${totalPages}`;
      const labelWidth = measureRunWidth(hb, hbBuffer, latinHbFont, bengaliHbFont, label, 8);
      drawShapedLine(
        pdfLib,
        doc,
        pages[i].page,
        hb,
        hbBuffer,
        latinHbFont,
        bengaliHbFont,
        pages[i].latinKey,
        pages[i].latinKey,
        label,
        A4_WIDTH - PDF_MARGIN - labelWidth,
        16,
        8,
        footerColor,
      );
    }

    return await doc.save();
  } finally {
    hbBuffer.clearContents();
    if (ownsHbFonts) {
      // Allow FinalizationRegistry to reclaim temporary WASM wrappers when unused.
    }
  }
}

/**
 * Browser entrypoint: lazy-loads HarfBuzz WASM, pdf-lib, fontkit, and Noto TTF
 * fonts on first Unicode PDF export, then builds a direct-download vector PDF.
 */
export async function buildHarfBuzzVectorPdf(
  jsonString: string,
  stats?: JsonStats,
): Promise<Uint8Array> {
  const assets = await loadBrowserHarfBuzzAssets();
  return buildHarfBuzzVectorPdfFromFonts(
    jsonString,
    stats,
    {
      latinFontBytes: assets.latinBytes,
      bengaliFontBytes: assets.bengaliBytes,
    },
    {
      pdfLib: assets.pdfLib,
      fontkit: assets.fontkit,
      hb: assets.hb,
      latinHbFont: assets.latinHbFont,
      bengaliHbFont: assets.bengaliHbFont,
    },
  );
}
