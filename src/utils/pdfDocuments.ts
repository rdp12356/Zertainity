import type { Content, ContentText, TDocumentDefinitions, TDocumentInformation, TableCell } from "pdfmake/interfaces";
import type { AnalysisResult } from "@/analysis_engine/types";

export interface ReportMetadata {
  studentName?: string;
  stageLabel?: string;
  board?: string;
  dateString?: string;
  filename?: string;
}

export interface AptitudeReport {
  grade: number | string;
  strengths: { name: string; pct: number }[];
  pathways?: { name: string; pct: number; subjects: string[]; careers: string[] }[];
  domains?: { name: string; pct: number }[];
  dateString?: string;
  year?: number;
}

export interface HistoryCareer {
  stream: string;
  match: number | null;
  category: string;
  description: string;
  reasons: string[];
  careers: string[];
}

export interface HistoryStream {
  streamName: string;
  matchScore: number | null;
  matchLevel: string;
  subjects: string[];
  careers: string[];
  reasons: string[];
  suitabilityAnalysis: string;
}

export interface HistoryReport {
  studentName: string;
  educationLevel: string;
  dateString: string;
  after10th: boolean;
  topRecommendation: string;
  topMatch: number | null;
  strengths: string;
  careers: HistoryCareer[];
  streams: HistoryStream[];
}

export type PdfRequest =
  | { kind: "assessment"; analysis: AnalysisResult; meta: ReportMetadata }
  | { kind: "aptitude"; report: AptitudeReport }
  | { kind: "history"; report: HistoryReport };

const teal = "#0ea5a4";
const dark = "#0f172a";
const muted = "#64748b";
const border = "#e2e8f0";
const pale = "#f8fafc";
const tealDark = "#0f766e";
const pageWidth = 595.28 - 2 * 42;

const scripts: [RegExp, string][] = [
  [/\p{Script=Devanagari}/u, "Devanagari"], [/\p{Script=Malayalam}/u, "Malayalam"],
  [/\p{Script=Tamil}/u, "Tamil"], [/\p{Script=Telugu}/u, "Telugu"], [/\p{Script=Bengali}/u, "Bengali"],
  [/\p{Script=Gujarati}/u, "Gujarati"], [/\p{Script=Kannada}/u, "Kannada"],
  [/\p{Script=Gurmukhi}/u, "Gurmukhi"], [/\p{Script=Oriya}/u, "Oriya"],
  [/\p{Script=Arabic}/u, "Arabic"], [/\p{Script=Cyrillic}/u, "Cyrillic"],
  [/\p{Script=Greek}/u, "Greek"], [/[\u1e00-\u1eff\u0102-\u0103\u0110-\u0111\u0128-\u0129\u0168-\u0169\u01a0-\u01a1\u01af-\u01b0]/u, "Vietnamese"],
  [/[\u0100-\u02ff]/u, "LatinExt"],
];

function runs(value: unknown): ContentText["text"] {
  const text = String(value ?? "—").normalize("NFC");
  const parts: { text: string; font?: string }[] = [];
  for (const char of text) {
    const code = char.charCodeAt(0);
    if ((code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127) continue;
    const last = parts[parts.length - 1];
    const font = /[\p{Mark}\u200c\u200d]/u.test(char) && last ? last.font : scripts.find(([pattern]) => pattern.test(char))?.[1];
    if (last && last.font === font) last.text += char;
    else parts.push(font ? { text: char, font } : { text: char });
  }
  return parts.length === 1 && !parts[0].font ? parts[0].text : parts;
}

function line(value: unknown, options: Omit<ContentText, "text"> = {}): ContentText {
  return { ...options, text: runs(value) };
}
function detail(label: string, value: unknown, color = "#475569"): ContentText {
  return { text: [line(label + ": ", { bold: true }), line(value)], color, fontSize: 9.4, margin: [0, 3, 0, 0] };
}
const heading = (value: string): Content => ({
  stack: [
    line(value, { bold: true, fontSize: 12.5, color: dark }),
    { canvas: [{ type: "line", x1: 0, x2: pageWidth, y1: 0, y2: 0, lineWidth: 0.7, lineColor: border }], margin: [0, 5, 0, 0] },
  ],
  headlineLevel: 1, margin: [0, 13, 0, 8],
});

function dataTable(headers: string[], widths: (number | "*")[], body: TableCell[][]): Content {
  return {
    table: {
      headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true, widths,
      body: [headers.map(h => line(h, { bold: true, fontSize: 8.5, color: dark, fillColor: "#f1f5f9" })), ...body],
    },
    layout: {
      hLineWidth: i => i === 0 ? 0 : 0.6,
      vLineWidth: () => 0,
      hLineColor: () => border,
      paddingLeft: () => 5, paddingRight: () => 5,
      paddingTop: () => 6, paddingBottom: () => 6,
      fillColor: row => row > 0 && row % 2 === 0 ? pale : null,
    },
    fontSize: 9.2, margin: [0, 0, 0, 5],
  };
}
function status(value: unknown, positive: boolean): ContentText {
  return line(value, { bold: true, color: positive ? tealDark : "#92400e", fontSize: 9 });
}

function card(title: string, score: string, body: Content[], alternate = false): Content {
  return {
    table: {
      widths: ["*"],
      // Keep ordinary cards together. Very long descriptions remain splittable.
      dontBreakRows: JSON.stringify(body).length < 1800,
      body: [[{ stack: [
        line(title, { bold: true, fontSize: 11.5 }),
        line(score, { fontSize: 9.5, bold: true, color: tealDark, margin: [0, 3, 0, 2] }),
        ...body,
      ], fillColor: alternate ? pale : "#ffffff" }]],
    },
    layout: {
      hLineWidth: () => 0.6, hLineColor: () => border,
      vLineWidth: i => i === 0 ? 3 : 0.6, vLineColor: i => i === 0 ? (alternate ? "#3b82f6" : teal) : border,
      paddingLeft: () => 11, paddingRight: () => 11, paddingTop: () => 9, paddingBottom: () => 9,
    },
    margin: [0, 0, 0, 7],
  };
}
function base(font: string, info: TDocumentInformation, dateString: string, content: Content[]): TDocumentDefinitions {
  return {
    pageSize: "A4", pageMargins: [42, 38, 42, 52], info, compress: true,
    defaultStyle: { font, fontSize: 10, color: dark, lineHeight: 1.15 },
    content,
    footer: (page, pages): Content => ({
      stack: [
        { canvas: [{ type: "line", x1: 0, x2: pageWidth, y1: 0, y2: 0, lineWidth: 0.6, lineColor: border }] },
        { columns: [line("Zertainity  ·  " + dateString, { fontSize: 8, color: muted }), line(`Page ${page} of ${pages}`, { fontSize: 8, color: muted, alignment: "right" })], margin: [0, 7, 0, 0] },
      ], margin: [42, 9, 42, 0],
    }),
    pageBreakBefore: (node, following) => node.headlineLevel === 1 && following.getFollowingNodesOnPage().length < 3,
  };
}

export function buildAssessmentDocument(analysis: AnalysisResult, meta: ReportMetadata = {}, logo?: string): TDocumentDefinitions {
  const name = meta.studentName || analysis.student_summary?.name || "Student";
  const stage = meta.stageLabel || (analysis.student_summary?.grade ? `Class ${analysis.student_summary.grade}` : "Class Guidance");
  const board = (meta.board || analysis.student_summary?.board || "CBSE").toUpperCase();
  const date = meta.dateString || new Date().toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric" });
  const content: Content[] = [
    { columns: [
      ...(logo ? [{ image: logo, width: 34 } as Content] : []),
      { width: "*", stack: [line("ZERTAINITY", { fontSize: 24, bold: true, color: teal }), line(`Authoritative Academic & Career Analysis Report · v${analysis.algorithm_version}`, { fontSize: 10, color: muted, margin: [0, 4, 0, 0] })] },
      { width: 175, stack: [detail("Student", name), detail("Curriculum", `${stage} · ${board}`), detail("Generated", date)], alignment: "right" },
    ], columnGap: 12, margin: [0, 0, 0, 10] },
    { canvas: [{ type: "line", x1: 0, y1: 0, x2: pageWidth, y2: 0, lineWidth: 2.4, lineColor: teal }], margin: [0, 0, 0, 13] },
    { table: { widths: ["*", "*", "*", "*"], body: [[
      ["Overall Academic Score", (analysis.academic_analysis?.overall_percentage ?? 0) + "%"],
      ["Performance Band", analysis.academic_analysis?.performance_category ?? "Good"],
      ["RIASEC Profile Code", analysis.riasec_profile?.code || "N/A"],
      ["Engine Confidence", Math.round((analysis.confidence ?? 0.95) * 100) + "%"],
    ].map(([label, value]) => ({ stack: [line(label, { color: muted, fontSize: 8.5, bold: true }), line(value, { color: tealDark, bold: true, fontSize: 14, margin: [0, 4, 0, 0] })], fillColor: pale }))] },
    layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => border, vLineColor: () => border, paddingLeft: () => 8, paddingRight: () => 8, paddingTop: () => 8, paddingBottom: () => 8 } },
    heading("1. Academic Performance & Subject Analysis"),
    dataTable(["Rank", "Subject", "Marks Obtained", "Max Marks", "Normalized %", "Classification"], [29, "*", 63, 49, 63, 88], (analysis.subject_analysis || []).map(s => [
      line("#" + s.rank), line(s.name, { bold: true }), line(s.raw_marks ?? s.marks), line(s.max_marks), line(s.percentage + "%", { bold: true }), status(s.category, s.percentage >= 65),
    ])),
  ];
  const trends = analysis.trend_analysis?.trend_status === "available";
  if (trends) content.push(heading("2. Historical Semester Performance Trends"),
    dataTable(["Subject", "Earlier Exam", "Recent Exam", "Point Difference", "Trajectory"], ["*", 75, 75, 85, 82], (analysis.trend_analysis.subjects || []).map(t => [
      line(t.name, { bold: true }), line(t.earlier_score + "%"), line(t.recent_score + "%"), line(`${t.change > 0 ? "+" : ""}${t.change} pts`, { bold: true }), status(t.direction.toUpperCase(), t.change >= 0),
    ])));
  if (analysis.recommended_streams?.length) content.push(heading(`${trends ? 3 : 2}. Recommended Senior Streams (Classes 11–12)`),
    ...analysis.recommended_streams.map((s, i) => card(s.stream_name, `${s.match_score}% Match (${s.match_level})`, [
      detail("Key Subjects", s.subjects.join(" · ")), line(s.suitability_analysis, { margin: [0, 4, 0, 0] }), detail("Career Alignment", s.careers.join(", "), tealDark),
    ], i > 0)));
  content.push(heading("Top Career Compatibility Matches"), ...(analysis.career_matches || []).slice(0, 5).map((c, i) => card(`${i + 1}. ${c.career} (${c.category})`, `${c.compatibility_score}% Compatibility · ${(c.eligibility?.status || "unknown").toUpperCase()}`, [
    line(c.description, { margin: [0, 3, 0, 0] }), detail("Strengths", (c.positive_factors || []).join(" • "), "#0369a1"),
    ...(c.next_steps?.length ? [detail("Next Steps", c.next_steps.slice(0, 2).join("; "))] : []),
  ])));
  content.push(heading("Verified Degree & Institution Pathways"), { columns: [
    { width: "*", stack: [line("Recommended Degrees / Programs", { bold: true }), ...(analysis.course_recommendations || []).slice(0, 5).map(c => line(`${c.course} (For ${c.based_on_careers.slice(0, 2).join(", ")})`, { margin: [0, 5, 0, 0], fontSize: 9.5 }))] },
    { width: "*", stack: [line("Verified Institutions (India)", { bold: true }), ...(analysis.college_recommendations || []).slice(0, 4).map(c => line(`${c.name} – ${c.location} (${c.rank || "Premier"})`, { margin: [0, 5, 0, 0], fontSize: 9.5 }))] },
  ], columnGap: 18 });
  content.push(heading("Diagnostic Insights & Recommendations"), ...(analysis.insights || []).map(i => detail(i.title, i.evidence.join("; "))),
    line(`Official Assessment Report deterministically generated by Zertainity Analysis Engine v${analysis.algorithm_version}. Intended for student and parental career planning. Verified on ${date}.`, { fontSize: 8.5, color: muted, margin: [0, 18, 0, 0] }));
  return base("Inter", { title: "Zertainity Official Career Assessment Report - " + name, author: "Zertainity" }, date, content);
}

export function buildAptitudeDocument(report: AptitudeReport, logo?: string): TDocumentDefinitions {
  const date = report.dateString || new Date().toLocaleDateString("en-US", { day: "numeric", month: "long", year: "numeric" });
  const content: Content[] = [
    { table: { widths: ["*", 88], body: [[
      { columns: [...(logo ? [{ width: 42, table: { widths: [32], body: [[{ image: logo, width: 32, fillColor: "#ffffff" }]] }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 3, paddingRight: () => 3, paddingTop: () => 3, paddingBottom: () => 3 }, margin: [0, 0, 7, 0] } as Content] : []), { width: "*", stack: [line("Zertainity", { fontSize: 23, bold: true, color: "#ffffff" }), line("COGNITIVE PROFILE", { fontSize: 10, bold: true, color: "#5eead4" })] }], fillColor: dark },
      { stack: [line("Grade Level", { fontSize: 10, color: "#cbd5e1" }), line(report.grade, { fontSize: 18, bold: true, color: "#ffffff" })], alignment: "right", fillColor: dark },
    ]] }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 14, paddingRight: () => 14, paddingTop: () => 14, paddingBottom: () => 14 } },
    line("Subject Aptitude Report", { fontSize: 26, bold: true, alignment: "center", margin: [0, 20, 0, 5] }),
    line("A detailed analysis of your cognitive strengths and ideal career pathways based on your assessment.", { color: muted, fontSize: 11, alignment: "center", margin: [20, 0, 20, 12] }),
    heading("Core Strengths"),
  ];
  const barWidth = (pageWidth - 28) / 2 - 5;
  const strengthRows: TableCell[][] = [];
  for (let i = 0; i < report.strengths.length; i += 2) {
    const row: TableCell[] = report.strengths.slice(i, i + 2).map(s => ({
      stack: [line(`${s.name} · ${s.pct}%`, { bold: true, fontSize: 10, margin: [0, 0, 0, 5] }), { canvas: [
        { type: "rect", x: 0, y: 0, w: barWidth, h: 7, r: 3, color: border },
        { type: "rect", x: 0, y: 0, w: barWidth * Math.max(0, Math.min(100, Number(s.pct) || 0)) / 100, h: 7, r: 3, color: teal },
      ] }],
    }));
    if (row.length < 2) row.push("");
    strengthRows.push(row);
  }
  if (strengthRows.length) content.push({ table: { widths: ["*", "*"], dontBreakRows: true, body: strengthRows }, layout: { hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 6, paddingRight: () => 6, paddingTop: () => 7, paddingBottom: () => 7 } });
  if (report.pathways) content.push(heading("Recommended Pathways"), ...report.pathways.map((p, i) => card(p.name, p.pct + "% Match", [detail("Key Subjects", p.subjects.join(" · ")), detail("Ideal Careers", p.careers.join(" · "), "#4338ca")], i > 0)));
  else content.push(heading("Domain Affinities"), ...(report.domains || []).map(d => card(d.name, d.pct + "% Affinity", [])));
  content.push(line(`© ${report.year ?? new Date().getFullYear()} Zertainity. All rights reserved. Generated on ${date}.`, { color: muted, fontSize: 8.5, margin: [0, 16, 0, 0] }));
  return base("Outfit", { title: "Subject Aptitude Report - Zertainity", author: "Zertainity", subject: "Cognitive Profile & Subject Aptitude" }, date, content);
}


/** A saved assessment is rendered from its persisted snapshot, not a new analysis. */
export function buildHistoryDocument(report: HistoryReport, logo?: string): TDocumentDefinitions {
  const score = (value: number | null) => value == null ? "Not recorded" : `${value}% Match`;
  const reasons = (items: string[]): Content[] => items.length
    ? [line("Why this fits:", { bold: true, fontSize: 9.5, margin: [0, 4, 0, 2] }), { ul: items.map(item => line(item)), fontSize: 9.5 }]
    : [];
  const suggestions = report.after10th
    ? report.streams.slice(0, 2).map(s => `${s.streamName} · ${score(s.matchScore)}`)
    : report.careers.slice(0, 2).map(c => `${c.stream} · ${score(c.match)}`);
  const content: Content[] = [
    { columns: [
      ...(logo ? [{ image: logo, width: 34, margin: [0, 0, 9, 0] } as Content] : []),
      { width: "*", stack: [
        line("Zertainity", { fontSize: 24, bold: true, color: teal }),
        line("zertainity.in", { fontSize: 10, color: muted }),
      ] },
      { width: 190, stack: [
        line("Assessment Report", { fontSize: 15, bold: true }),
        detail("Generated", report.dateString),
      ], alignment: "right" },
    ], columnGap: 8, margin: [0, 0, 0, 10] },
    { canvas: [{ type: "line", x1: 0, y1: 0, x2: pageWidth, y2: 0, lineWidth: 2.4, lineColor: teal }], margin: [0, 0, 0, 12] },
    { columns: [detail("Student", report.studentName), detail("Level", report.educationLevel)], columnGap: 12, margin: [0, 0, 0, 12] },
    { table: { widths: ["*", "*"], dontBreakRows: true, body: [[
      { stack: [
        line("Overall Match", { bold: true, color: muted, fontSize: 10 }),
        line(report.topMatch == null ? "Not recorded" : `${report.topMatch}%`, { bold: true, color: tealDark, fontSize: 23, margin: [0, 4, 0, 4] }),
        detail("Top suggested career", report.topRecommendation || "Not recorded"),
      ], fillColor: pale },
      { stack: [
        line(report.after10th ? "Recommended Streams" : "Top Career Paths", { bold: true, fontSize: 10, color: muted }),
        ...(suggestions.length ? suggestions.map(s => line(s, { bold: true, margin: [0, 6, 0, 0] })) : [line("No recommendations saved", { color: muted })]),
      ], fillColor: pale },
    ]] }, layout: { hLineWidth: () => 0.6, vLineWidth: () => 0.6, hLineColor: () => border, vLineColor: () => border, paddingLeft: () => 10, paddingRight: () => 10, paddingTop: () => 10, paddingBottom: () => 10 } },
    heading("Your Strengths"),
    line(report.strengths),
  ];
  if (report.after10th && report.streams.length) {
    content.push(heading("Recommended High School Streams (Class 11 & 12)"), ...report.streams.map((s, i) =>
      card(s.streamName, [score(s.matchScore), s.matchLevel].filter(Boolean).join(" · "), [
        ...(s.subjects.length ? [detail("Core Subjects", s.subjects.join(" · "))] : []),
        ...(s.suitabilityAnalysis ? [line(s.suitabilityAnalysis, { margin: [0, 4, 0, 0] })] : []),
        ...reasons(s.reasons),
        ...(s.careers.length ? [detail("Potential Careers", s.careers.join(", "), tealDark)] : []),
      ], i > 0)));
  }
  content.push(heading("Recommended Career Paths"), ...(report.careers.length
    ? report.careers.map((c, i) => card(`${i + 1}. ${c.stream}`, score(c.match), [
      ...(c.category ? [line(c.category, { color: muted, fontSize: 9 })] : []),
      ...(c.description ? [line(c.description, { margin: [0, 4, 0, 0] })] : []),
      ...reasons(c.reasons),
      ...(c.careers.length ? [detail("Career options", c.careers.join(", "))] : []),
    ], i > 0))
    : [line("No career recommendations were saved with this assessment.", { color: muted })]));
  content.push(heading("Important Note"),
    line("This report is guidance-oriented and should be used alongside discussions with parents, teachers, counsellors, and official admission or exam sources.", { color: "#475569" }),
    line("This report is generated from your saved Zertainity assessment. Use it as guidance alongside counselling and academic advice.", { color: muted, fontSize: 8.5, margin: [0, 15, 0, 0] }));
  return base("Inter", { title: "Zertainity Career Assessment Report", author: "Zertainity", subject: "Saved Career Assessment" }, report.dateString, content);
}
