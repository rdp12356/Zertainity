import { createWorker, OEM } from 'tesseract.js';

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PIXELS = 4_000_000;

async function recognize(canvas: HTMLCanvasElement, progress: (s: string) => void, signal: AbortSignal): Promise<string> {
  const base = new URL(import.meta.env.BASE_URL + 'ocr-v6/', window.location.origin).href;
  const loading = createWorker('eng', OEM.LSTM_ONLY, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base,
    workerBlobURL: false, cacheMethod: 'none',
    errorHandler: () => { /* initialization/recognition errors are handled by the caller */ },
    logger: event => progress(event.status + (event.progress > 0 ? ` ${Math.round(event.progress * 100)}%` : '')),
  });
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new DOMException('Cancelled', 'AbortError'));
    else signal.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
  });
  // A worker that finishes starting after cancellation is immediately released.
  void loading.then(w => { if (signal.aborted) void w.terminate(); }, () => undefined);
  const worker = await Promise.race([loading, aborted]);
  const cancel = () => { void worker.terminate(); };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    signal.throwIfAborted();
    // Termination does not guarantee the pending recognize promise rejects.
    const result = await Promise.race([worker.recognize(canvas), aborted]);
    return result.data.text;
  } finally {
    signal.removeEventListener('abort', cancel);
    await worker.terminate();
  }
}

function makeCanvas(width: number, height: number) {
  const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (width * height)), 2200 / Math.max(width, height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  return canvas;
}

export async function readMarksheet(file: File, progress: (s: string) => void, signal: AbortSignal): Promise<string> {
  if (!file.size || file.size > MAX_FILE_BYTES) throw new Error('Choose a non-empty file up to 10 MB.');
  const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const pdf = String.fromCharCode(...header.slice(0, 5)) === '%PDF-';
  const jpg = header[0] === 255 && header[1] === 216 && header[2] === 255;
  const png = header[0] === 137 && header[1] === 80 && header[2] === 78 && header[3] === 71;
  const webp = String.fromCharCode(...header.slice(0, 4)) === 'RIFF' && String.fromCharCode(...header.slice(8, 12)) === 'WEBP';
  if (!pdf && !jpg && !png && !webp) throw new Error('Choose a PDF, JPEG, PNG or WebP file.');
  signal.throwIfAborted();
  if (pdf) {
    progress('Reading PDF locally');
    const [{ getDocument, GlobalWorkerOptions }, { default: workerUrl }] = await Promise.all([
      import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]);
    GlobalWorkerOptions.workerSrc = workerUrl;
    const task = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false, enableXfa: false, useWasm: false, useSystemFonts: false, maxImageSize: MAX_PIXELS });
    const cancel = () => { void task.destroy(); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
      const documentPdf = await task.promise;
      if (documentPdf.numPages > 3) throw new Error('Choose a marksheet PDF with at most 3 pages.');
      const lines: string[] = [];
      for (let i = 1; i <= documentPdf.numPages; i++) {
        signal.throwIfAborted();
        progress(`Reading page ${i} of ${documentPdf.numPages}`);
        const page = await documentPdf.getPage(i);
        const content = await page.getTextContent();
        // Coordinates group table cells into rows even if PDF text items are split.
        const rows = new Map<number, { x: number; value: string }[]>();
        for (const item of content.items) {
          if (!('str' in item)) continue;
          const y = Math.round(item.transform[5] / 3) * 3;
          const row = rows.get(y) || [];
          row.push({ x: item.transform[4], value: item.str });
          rows.set(y, row);
        }
        const extracted = [...rows.entries()].sort((a,b) => b[0] - a[0]).map(([,row]) => row.sort((a,b) => a.x-b.x).map(cell => cell.value).join(' ')).join('\n');
        if (extracted.trim().length > 40) lines.push(extracted);
        else {
          const viewport = page.getViewport({ scale: 2 });
          const canvas = makeCanvas(viewport.width, viewport.height);
          const scaled = page.getViewport({ scale: 2 * canvas.width / viewport.width });
          try {
            await page.render({ canvas, viewport: scaled }).promise;
            lines.push(await recognize(canvas, progress, signal));
          } finally { canvas.width = canvas.height = 1; }
        }
        page.cleanup();
      }
      return lines.join('\n');
    } finally { signal.removeEventListener('abort', cancel); await task.destroy(); }
  }
  progress('Preparing image');
  const bitmap = await createImageBitmap(file);
  const canvas = makeCanvas(bitmap.width, bitmap.height);
  try {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Image processing is unavailable.');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return await recognize(canvas, progress, signal);
  } finally { bitmap.close(); canvas.width = canvas.height = 1; }
}
