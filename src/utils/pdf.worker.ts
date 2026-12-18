import { renderPdf } from "./pdfRenderer";
import type { PdfRequest } from "./pdfDocuments";

self.addEventListener("message", async (event: MessageEvent<PdfRequest>) => {
  // A dedicated worker receives messages only from its creator. Worker
  // MessageEvents normally have an empty origin; reject any foreign origin
  // if an origin is supplied by the runtime.
  if (event.origin && event.origin !== self.location.origin) return;
  const request = event.data;
  if (!request || typeof request !== "object" ||
      (request.kind !== "assessment" && request.kind !== "aptitude" && request.kind !== "history")) {
    self.postMessage({ error: "Invalid report request." });
    return;
  }
  try {
    const buffer = await renderPdf(request);
    self.postMessage({ buffer }, { transfer: [buffer] });
  } catch {
    self.postMessage({ error: "Unable to create the PDF. Please try again." });
  }
});

