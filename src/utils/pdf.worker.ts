import { renderPdf } from "./pdfRenderer";
import type { PdfRequest } from "./pdfDocuments";

self.addEventListener("message", async (event: MessageEvent<PdfRequest>) => {
  try {
    const buffer = await renderPdf(event.data);
    self.postMessage({ buffer }, { transfer: [buffer] });
  } catch {
    self.postMessage({ error: "Unable to create the PDF. Please try again." });
  }
});
