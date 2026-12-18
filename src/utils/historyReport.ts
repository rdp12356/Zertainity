import type { HistoryReport, HistoryCareer, HistoryStream } from "./pdfDocuments";

export interface HistoryReportEntry {
  education_level: string;
  created_at: string;
  top_recommendation: string | null;
  top_match_percent: number | null;
  strengths?: string | null;
  all_recommendations: unknown;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function string(value: unknown): string {
  return typeof value === "string" ? value : "";
}
function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}
function percent(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim())) return null;
  const score = Number(value);
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : null;
}
function careers(value: unknown): HistoryCareer[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const row = record(item);
    const stream = string(row.stream);
    if (!stream) return [];
    return [{ stream, match: percent(row.match), category: string(row.category), description: string(row.description), reasons: strings(row.reasons), careers: strings(row.careers) }];
  });
}
function streams(value: unknown): HistoryStream[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(item => {
    const row = record(item);
    const streamName = string(row.streamName);
    if (!streamName) return [];
    return [{ streamName, matchScore: percent(row.matchScore), matchLevel: string(row.matchLevel), subjects: strings(row.subjects), careers: strings(row.careers), reasons: strings(row.reasons), suitabilityAnalysis: string(row.suitabilityAnalysis) }];
  });
}

/** Normalize the two persisted assessment formats without recalculating saved scores. */
export function prepareHistoryReport(
  entry: HistoryReportEntry,
  studentName: string,
  computeStreams: (recs: HistoryCareer[]) => unknown,
): { report: HistoryReport; filename: string } {
  const payload = record(entry.all_recommendations);
  const recs = careers(Array.isArray(entry.all_recommendations) ? entry.all_recommendations : payload.careers);
  const after10th = entry.education_level === "after-10th";
  const storedStreams = streams(payload._streams);
  const recommendedStreams = after10th
    ? (storedStreams.length ? storedStreams : recs.length ? streams(computeStreams(recs)) : [])
    : [];
  const topRecommendation = entry.top_recommendation || recs[0]?.stream || "";
  const topMatch = percent(entry.top_match_percent) ?? recs[0]?.match ?? null;
  const strengths = string(entry.strengths) || string(payload._strengths) ||
    (topRecommendation ? `Your top career match is ${topRecommendation}${topMatch == null ? "." : ` at ${topMatch}% fit.`}` : "No strength summary was saved with this assessment.");
  const date = new Date(entry.created_at);
  const validDate = !Number.isNaN(date.getTime());
  const dateString = validDate ? date.toLocaleDateString("en-IN", {
    day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  }) : "Date unavailable";
  // Preserve the original history filenames, including the saved time.
  const day = validDate ? entry.created_at.slice(0, 10) : "undated";
  const time = validDate ? entry.created_at.split("T")[1]?.replace(":", "").slice(0, 4) : "";
  return {
    filename: `zertainity-assessment-${day}${time ? `-${time}` : ""}.pdf`,
    report: {
      studentName, dateString, after10th,
      educationLevel: after10th ? "After 10th" : entry.education_level === "after-12th" ? "After 12th" : entry.education_level,
      topRecommendation, topMatch, strengths, careers: recs, streams: recommendedStreams,
    },
  };
}
