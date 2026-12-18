import pdfMake from "pdfmake/build/pdfmake";
import type { TDocumentDefinitions, TFontDictionary, TVirtualFileSystem } from "pdfmake/interfaces";
import { buildAssessmentDocument, buildAptitudeDocument, buildHistoryDocument, type PdfRequest } from "./pdfDocuments";

import InterRegular from "@fontsource/inter/files/inter-latin-400-normal.woff?url";
import InterBold from "@fontsource/inter/files/inter-latin-700-normal.woff?url";
import OutfitRegular from "@fontsource/outfit/files/outfit-latin-400-normal.woff?url";
import OutfitBold from "@fontsource/outfit/files/outfit-latin-700-normal.woff?url";
import LatinExtRegular from "@fontsource/inter/files/inter-latin-ext-400-normal.woff?url";
import LatinExtBold from "@fontsource/inter/files/inter-latin-ext-700-normal.woff?url";
import CyrillicRegular from "@fontsource/noto-sans/files/noto-sans-cyrillic-400-normal.woff?url";
import CyrillicBold from "@fontsource/noto-sans/files/noto-sans-cyrillic-700-normal.woff?url";
import GreekRegular from "@fontsource/noto-sans/files/noto-sans-greek-400-normal.woff?url";
import GreekBold from "@fontsource/noto-sans/files/noto-sans-greek-700-normal.woff?url";
import VietnameseRegular from "@fontsource/noto-sans/files/noto-sans-vietnamese-400-normal.woff?url";
import VietnameseBold from "@fontsource/noto-sans/files/noto-sans-vietnamese-700-normal.woff?url";
import DevanagariRegular from "@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-400-normal.woff?url";
import DevanagariBold from "@fontsource/noto-sans-devanagari/files/noto-sans-devanagari-devanagari-700-normal.woff?url";
import MalayalamRegular from "@fontsource/noto-sans-malayalam/files/noto-sans-malayalam-malayalam-400-normal.woff?url";
import MalayalamBold from "@fontsource/noto-sans-malayalam/files/noto-sans-malayalam-malayalam-700-normal.woff?url";
import TamilRegular from "@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-400-normal.woff?url";
import TamilBold from "@fontsource/noto-sans-tamil/files/noto-sans-tamil-tamil-700-normal.woff?url";
import TeluguRegular from "@fontsource/noto-sans-telugu/files/noto-sans-telugu-telugu-400-normal.woff?url";
import TeluguBold from "@fontsource/noto-sans-telugu/files/noto-sans-telugu-telugu-700-normal.woff?url";
import BengaliRegular from "@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-400-normal.woff?url";
import BengaliBold from "@fontsource/noto-sans-bengali/files/noto-sans-bengali-bengali-700-normal.woff?url";
import GujaratiRegular from "@fontsource/noto-sans-gujarati/files/noto-sans-gujarati-gujarati-400-normal.woff?url";
import GujaratiBold from "@fontsource/noto-sans-gujarati/files/noto-sans-gujarati-gujarati-700-normal.woff?url";
import KannadaRegular from "@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada-400-normal.woff?url";
import KannadaBold from "@fontsource/noto-sans-kannada/files/noto-sans-kannada-kannada-700-normal.woff?url";
import GurmukhiRegular from "@fontsource/noto-sans-gurmukhi/files/noto-sans-gurmukhi-gurmukhi-400-normal.woff?url";
import GurmukhiBold from "@fontsource/noto-sans-gurmukhi/files/noto-sans-gurmukhi-gurmukhi-700-normal.woff?url";
import OriyaRegular from "@fontsource/noto-sans-oriya/files/noto-sans-oriya-oriya-400-normal.woff?url";
import OriyaBold from "@fontsource/noto-sans-oriya/files/noto-sans-oriya-oriya-700-normal.woff?url";
import ArabicRegular from "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-400-normal.woff?url";
import ArabicBold from "@fontsource/noto-sans-arabic/files/noto-sans-arabic-arabic-700-normal.woff?url";

const fontAssets: Record<string, [string, string]> = {
  Inter: [InterRegular, InterBold],
  Outfit: [OutfitRegular, OutfitBold],
  LatinExt: [LatinExtRegular, LatinExtBold],
  Cyrillic: [CyrillicRegular, CyrillicBold],
  Greek: [GreekRegular, GreekBold],
  Vietnamese: [VietnameseRegular, VietnameseBold],
  Devanagari: [DevanagariRegular, DevanagariBold],
  Malayalam: [MalayalamRegular, MalayalamBold],
  Tamil: [TamilRegular, TamilBold],
  Telugu: [TeluguRegular, TeluguBold],
  Bengali: [BengaliRegular, BengaliBold],
  Gujarati: [GujaratiRegular, GujaratiBold],
  Kannada: [KannadaRegular, KannadaBold],
  Gurmukhi: [GurmukhiRegular, GurmukhiBold],
  Oriya: [OriyaRegular, OriyaBold],
  Arabic: [ArabicRegular, ArabicBold],
};

// All report resources are bundled same-origin assets, never student-controlled URLs.
const fontCache = new Map<string, Promise<Uint8Array>>();
async function asset(path: string): Promise<Uint8Array> {
  const url = new URL(path, globalThis.location.href);
  if (url.protocol !== "data:" && url.origin !== globalThis.location.origin) throw new Error("Unexpected PDF asset origin");
  const response = await fetch(url, { credentials: "same-origin", redirect: "error" });
  if (!response.ok) throw new Error("Unable to load report resources");
  return new Uint8Array(await response.arrayBuffer());
}
function fontData(path: string): Promise<Uint8Array> {
  const cached = fontCache.get(path);
  if (cached) return cached;
  const pending = asset(path).catch(error => { fontCache.delete(path); throw error; });
  fontCache.set(path, pending);
  return pending;
}

function neededFonts(definition: TDocumentDefinitions): Set<string> {
  const fonts = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === "object") {
      if ("font" in node && typeof node.font === "string") fonts.add(node.font);
      Object.values(node).forEach(walk);
    }
  };
  walk(definition.defaultStyle);
  walk(definition.content);
  return fonts;
}

async function logoData(): Promise<string | undefined> {
  try {
    const bytes = await asset(new URL("/report-mark.png", globalThis.location.href).href);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return "data:image/png;base64," + btoa(binary);
  } catch {
    // A missing optional logo must not prevent a report from downloading.
    return undefined;
  }
}

export async function renderPdf(request: PdfRequest): Promise<ArrayBuffer> {
  const definition = request.kind === "assessment"
    ? buildAssessmentDocument(request.analysis, request.meta, await logoData())
    : request.kind === "history"
      ? buildHistoryDocument(request.report, await logoData())
      : buildAptitudeDocument(request.report, await logoData());
  const fonts: TFontDictionary = {};
  const vfs: TVirtualFileSystem = {};
  await Promise.all([...neededFonts(definition)].map(async family => {
    const paths = fontAssets[family];
    if (!paths) throw new Error("Unknown PDF font");
    const regular = family + "-regular.woff", bold = family + "-bold.woff";
    const [normalData, boldData] = await Promise.all(paths.map(fontData));
    vfs[regular] = { data: normalData };
    vfs[bold] = { data: boldData };
    fonts[family] = { normal: regular, bold, italics: regular, bolditalics: bold };
  }));
  // No PDF-specified URL is ever fetched or embedded.
  pdfMake.setUrlAccessPolicy(() => false);
  pdfMake.addVirtualFileSystem(vfs);
  pdfMake.setFonts(fonts);
  const result = await pdfMake.createPdf(definition).getBuffer();
  // Copy into a transferable ArrayBuffer independent of the library's Buffer.
  return Uint8Array.from(result).buffer;
}

