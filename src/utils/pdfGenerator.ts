import type { PdfStage } from "@/hooks/usePdfDownload";
import type { AnalysisResult } from "@/analysis_engine/types";
import type { AptitudeReport, HistoryReport, PdfRequest, ReportMetadata } from "./pdfDocuments";
export type { ReportMetadata } from "./pdfDocuments";

// Start a dedicated worker only when a report is requested. Its own heap is
// released after rendering; ordinary navigation never downloads the renderer.
function renderInWorker(request: PdfRequest): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL("./pdf.worker.ts", import.meta.url), { type: "module" });
    } catch {
      // Older browsers without module-worker support still generate locally.
      void import("./pdfRenderer").then(module => module.renderPdf(request)).then(resolve, reject);
      return;
    }
    const timeout = window.setTimeout(() => finish(() => reject(new Error("PDF generation timed out. Please try again."))), 45000);
    function finish(callback: () => void) {
      window.clearTimeout(timeout);
      worker.terminate();
      callback();
    }
    worker.onmessage = (event: MessageEvent<{ buffer?: ArrayBuffer; error?: string }>) => {
      const { buffer, error } = event.data;
      finish(() => buffer ? resolve(buffer) : reject(new Error(error || "PDF creation failed")));
    };
    worker.onerror = () => finish(() => {
      // Fallback only if the worker could not run (e.g. browser policy).
      void import("./pdfRenderer").then(module => module.renderPdf(request)).then(resolve, reject);
    });
    try { worker.postMessage(request); }
    catch (error) { finish(() => reject(error)); }
  });
}

async function download(request: PdfRequest, filename: string, onStage?: (stage: PdfStage) => void): Promise<void> {
  onStage?.("rendering");
  const buffer = await renderInWorker(request);
  onStage?.("saving");
  const url = URL.createObjectURL(new Blob([buffer], { type: "application/pdf" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = Array.from(filename.replace(/[\\/:*?"<>|]/g, "_"), char => char.charCodeAt(0) < 32 ? "_" : char).join("");
  document.body.appendChild(anchor);
  try { anchor.click(); }
  finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
}

export function downloadAssessmentReportPdf(analysis: AnalysisResult, meta: ReportMetadata = {}, onStage?: (stage: PdfStage) => void): Promise<void> {
  return download({ kind: "assessment", analysis, meta }, meta.filename || `zertainity-assessment-${new Date().toISOString().slice(0, 10)}.pdf`, onStage);
}

export function downloadSubjectAptitudeReportPdf(report: AptitudeReport, onStage?: (stage: PdfStage) => void): Promise<void> {
  return download({ kind: "aptitude", report }, "Subject_Aptitude_Report.pdf", onStage);
}


export function downloadHistoryReportPdf(report: HistoryReport, filename: string, onStage?: (stage: PdfStage) => void): Promise<void> {
  return download({ kind: "history", report }, filename, onStage);
}
