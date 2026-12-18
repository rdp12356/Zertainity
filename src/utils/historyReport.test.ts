/** @jest-environment node */
import { prepareHistoryReport } from "./historyReport";
import { buildHistoryDocument } from "./pdfDocuments";
import { withHistoryDeadline } from "./historyRequest";

const career = { stream: "Software Engineer", match: 84, category: "Technology", description: "Build software systems", reasons: ["Strong logical reasoning"], careers: ["Full-stack development"] };
const stream = { streamName: "Science (PCM)", matchScore: 84, matchLevel: "High Match", subjects: ["Mathematics", "Physics"], careers: ["Software Engineer"], reasons: ["Strong alignment"], suitabilityAnalysis: "Suitable for technology pathways" };
const entry = { education_level: "after-10th", created_at: "2026-12-18T12:05:00Z", top_recommendation: "Software Engineer", top_match_percent: 84 };

test("saved history preserves stored strengths, pathways, score and original filename", () => {
  const compute = jest.fn(() => []);
  const { report, filename } = prepareHistoryReport({ ...entry, all_recommendations: { careers: [career], _strengths: "Logical reasoning", _streams: [stream] } }, "Student", compute);
  expect(compute).not.toHaveBeenCalled();
  expect(filename).toBe("zertainity-assessment-2026-12-18-1205.pdf");
  expect(report.topMatch).toBe(84);
  const doc = buildHistoryDocument(report);
  const content = JSON.stringify(doc.content);
  for (const term of ["Your Strengths", "Logical reasoning", "Recommended High School Streams", "Science (PCM)", "Software Engineer", "84% Match", "Strong logical reasoning", "Full-stack development", "Important Note"]) expect(content).toContain(term);
  expect(doc.pageSize).toBe("A4");
});

test("legacy array snapshots receive the existing stream fallback, including a real zero score", () => {
  const compute = jest.fn(() => [stream]);
  const { report } = prepareHistoryReport({ ...entry, top_match_percent: 0, all_recommendations: [career] }, "Student", compute);
  expect(compute).toHaveBeenCalledWith([career]);
  expect(report.topMatch).toBe(0);
  expect(report.streams).toEqual([stream]);
});

test("malformed or empty historic entries cannot crash the document or fabricate scores", () => {
  const compute = jest.fn(() => []);
  const { report } = prepareHistoryReport({ ...entry, top_recommendation: null, top_match_percent: null, all_recommendations: { careers: [null, { stream: "", match: "no" }], _streams: "invalid", _strengths: 15 } }, "<img src=https://example.invalid/p>", compute);
  expect(report.careers).toEqual([]);
  expect(report.topMatch).toBeNull();
  expect(compute).not.toHaveBeenCalled();
  const content = JSON.stringify(buildHistoryDocument(report).content);
  expect(content).toContain("Not recorded");
  expect(content).toContain("<img src=https://example.invalid/p>");
  expect(content).not.toContain('"image":');
});

test("history renderer creates an actual PDF with multiple pages and all recommendations", async () => {
  const pdfMake = require("pdfmake/build/pdfmake") as typeof import("pdfmake");
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const normal = readFileSync(require.resolve("@fontsource/inter/files/inter-latin-400-normal.woff"));
  const bold = readFileSync(require.resolve("@fontsource/inter/files/inter-latin-700-normal.woff"));
  pdfMake.addVirtualFileSystem({ "history-normal.woff": normal.toString("base64"), "history-bold.woff": bold.toString("base64") });
  pdfMake.setFonts({ Inter: { normal: "history-normal.woff", bold: "history-bold.woff" } });
  pdfMake.setUrlAccessPolicy(() => false);
  const { report } = prepareHistoryReport({ ...entry, education_level: "after-12th", all_recommendations: Array.from({length: 30}, (_, i) => ({ ...career, stream: `Career ${i + 1}` })) }, "Test Student", () => []);
  const doc = buildHistoryDocument(report);
  expect(JSON.stringify(doc.content)).toContain("Career 30");
  const bytes = Buffer.from(await pdfMake.createPdf(doc).getBuffer());
  expect(bytes.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect((bytes.toString("latin1").match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  expect(bytes.length).toBeLessThan(200_000);
}, 15000);

test("stalled history fetch rejects and aborts rather than loading forever", async () => {
  const controller = new AbortController();
  await expect(withHistoryDeadline(new Promise(() => {}), controller, 10)).rejects.toThrow("timed out");
  expect(controller.signal.aborted).toBe(true);
});

test("history deadlines clear on success and cancel immediately on navigation", async () => {
  const controller = new AbortController();
  await expect(withHistoryDeadline(Promise.resolve(["saved"]), controller, 100)).resolves.toEqual(["saved"]);
  expect(controller.signal.aborted).toBe(false);
  const navigating = new AbortController();
  const pending = withHistoryDeadline(new Promise(() => {}), navigating, 1000);
  navigating.abort();
  await expect(pending).rejects.toThrow("cancelled");
});

test("Settings history no longer invokes the remote PDF service", () => {
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const settings = readFileSync("src/pages/Settings.tsx", "utf8");
  expect(settings).toContain("await downloadHistoryReportPdf(report, filename, setStage)");
  expect(settings).not.toContain("generate-pdf");
});
