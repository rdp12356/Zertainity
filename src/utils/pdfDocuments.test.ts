/** @jest-environment node */
import { buildAssessmentDocument, buildAptitudeDocument, buildHistoryDocument } from "./pdfDocuments";
import type { AnalysisResult } from "@/analysis_engine/types";

const analysis = {
  algorithm_version: "1.0", student_summary: { name: "Student മലയാളം", grade: 12, board: "CBSE" },
  academic_analysis: { overall_percentage: 87, performance_category: "Excellent" }, confidence: 0.91,
  riasec_profile: { code: "IES" },
  subject_analysis: Array.from({ length: 25 }, (_, i) => ({ rank: i + 1, name: "Subject " + (i + 1) + " – Advanced Studies", raw_marks: 87, max_marks: 100, percentage: 87, category: "Excellent" })),
  trend_analysis: { trend_status: "available", subjects: [{ name: "English", earlier_score: 80, recent_score: 90, change: 10, direction: "improved" }] },
  recommended_streams: [{ stream_name: "Science", match_score: 94, match_level: "High Match", subjects: ["Physics", "Mathematics"], careers: ["Engineering"], suitability_analysis: "A strong fit." }],
  career_matches: [{ career: "Data Scientist", category: "Technology", compatibility_score: 95, eligibility: { status: "verified" }, description: "Detailed career description.", positive_factors: ["Mathematics"], next_steps: ["Explore programs"] }],
  course_recommendations: [{ course: "BSc", based_on_careers: ["Data Scientist"] }],
  college_recommendations: [{ name: "Example Institute", location: "Kochi" }],
  insights: [{ title: "Academic strength", evidence: ["Consistent performance"] }],
} as unknown as AnalysisResult;

test("assessment keeps all sections and actual data, repeats headers and uses A4", () => {
  const doc = buildAssessmentDocument(analysis, { dateString: "18 December 2026" });
  const json = JSON.stringify(doc.content);
  expect(doc.pageSize).toBe("A4");
  for (const term of ["Subject 25", "Historical Semester Performance Trends", "Data Scientist", "Example Institute", "Academic strength", "Malayalam", "87%", "91%"]) expect(json).toContain(term);
  expect(json).toContain('"headerRows":1');
  expect(doc.info?.author).toBe("Zertainity");
});

test("aptitude preserves both pathways and domain variants, not remote URLs", () => {
  const base = { grade: "Grade 10", strengths: [{ name: "Mathematics", pct: 92 }] };
  const pathways = buildAptitudeDocument({ ...base, pathways: [{ name: "Science", pct: 90, subjects: ["Physics"], careers: ["Engineer"] }] });
  const domains = buildAptitudeDocument({ ...base, domains: [{ name: "Creative", pct: 85 }] });
  expect(JSON.stringify(pathways.content)).toContain("Engineer");
  expect(JSON.stringify(pathways.content)).toContain("90% Match");
  expect(JSON.stringify(domains.content)).toContain("85% Affinity");
  expect(JSON.stringify(domains.content)).not.toContain("https://");
  expect(domains.info?.title).toBe("Subject Aptitude Report - Zertainity");
});

test("student text is data, not HTML or a remote image reference", () => {
  const text = "<img src=https://example.invalid/private>";
  const doc = buildAssessmentDocument(analysis, { studentName: text });
  expect(JSON.stringify(doc.content)).toContain(text);
  expect(JSON.stringify(doc.content)).not.toContain('"image":');
});

export { analysis };

test("browser PDF engine renders a selectable multi-page report with bundled fonts", async () => {
  const pdfMake = require("pdfmake/build/pdfmake") as typeof import("pdfmake");
  const { readFileSync } = require("node:fs") as typeof import("node:fs");
  const normal = readFileSync(require.resolve("@fontsource/inter/files/inter-latin-400-normal.woff"));
  const bold = readFileSync(require.resolve("@fontsource/inter/files/inter-latin-700-normal.woff"));
  pdfMake.addVirtualFileSystem({ "test-normal.woff": normal.toString("base64"), "test-bold.woff": bold.toString("base64") });
  pdfMake.setFonts({ Inter: { normal: "test-normal.woff", bold: "test-bold.woff" } });
  pdfMake.setUrlAccessPolicy(() => false);
  const document = buildAssessmentDocument(analysis, { studentName: "Test Student", dateString: "18 December 2026" });
  const result = Buffer.from(await pdfMake.createPdf(document).getBuffer());
  expect(result.subarray(0, 5).toString("ascii")).toBe("%PDF-");
  expect((result.toString("latin1").match(/\/Type \/Page\b/g) || []).length).toBeGreaterThan(1);
  expect(result.length).toBeLessThan(200_000);
}, 15000);


test("all report headers use one truecolor transparent mark", () => {
  const png = require("node:fs").readFileSync("public/report-mark.png") as Buffer;
  // Indexed 4-bit PNGs can appear twice in the PDF decoder.
  expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([256, 256, 8, 6]);
  const logo = "data:image/png;base64," + png.toString("base64");
  const reports = [
    buildAssessmentDocument(analysis, {}, logo),
    buildAptitudeDocument({ grade: "Grade 10", strengths: [] }, logo),
    buildHistoryDocument({ studentName: "Student", educationLevel: "After 12th", dateString: "Today", after10th: false, topRecommendation: "", topMatch: null, strengths: "", careers: [], streams: [] }, logo),
  ];
  for (const report of reports) expect(JSON.stringify(report.content).split(logo)).toHaveLength(2);
});
