import type { CollegeProfile } from "@/analysis_engine/types";
import { ADMISSION_HISTORY } from "./admissionHistory";

export type ProgrammeFee = { amount: number; year: string; source: string };
// First-year published tuition + special fees only; not total cost or a current quote.
export const FIRST_YEAR_FEES: Record<string, ProgrammeFee> = {
  "rajagiri-rcss|BCA (Hons)": {
    amount: 44020, year: "2025–26", source: "https://rajagiri.edu/admission-course-fee-details",
  },
};

export type CollegeFilters = { query: string; location: string; maxFee: string; verifiedOnly: boolean };
export type ProgrammeListing = { college: CollegeProfile; course: string; fee?: ProgrammeFee };

export function collegeProgrammes(colleges: CollegeProfile[]): ProgrammeListing[] {
  return colleges.flatMap(college => college.courses.filter(course =>
    !/^(?:m\.?\s*(?:tech|sc|com|des|arch|ca|ba|phil|d|s|pp)|llm|pgd|phd|master|postgraduate)\b/i.test(course)
  ).map(course => ({ college, course, fee: FIRST_YEAR_FEES[college.id + "|" + course] })));
}

export function filterProgrammes(programmes: ProgrammeListing[], filters: CollegeFilters): ProgrammeListing[] {
  const query = filters.query.trim().toLowerCase();
  const location = filters.location.trim().toLowerCase();
  const feeLimit = filters.maxFee.trim() === "" ? null : Number(filters.maxFee);
  return programmes.filter(({ college, course, fee }) => {
    const evidence = college.programme_evidence?.[course];
    const searchable = (college.name + " " + college.location + " " + course).toLowerCase();
    return query.split(/\s+/).every(token => searchable.includes(token)) &&
      college.location.toLowerCase().includes(location) &&
      (!filters.verifiedOnly || Boolean(evidence)) &&
      (feeLimit === null || (Number.isFinite(feeLimit) && feeLimit >= 0 && fee !== undefined && fee.amount <= feeLimit));
  });
}

export function historicalComparisons(collegeId: string, course: string, category: string, score: number) {
  // Records are explicitly from CUET 2025–26 only. Never compare board percentages,
  // ranks or another exam/score scale. No numerical probability is inferred.
  if (!Number.isFinite(score) || score < 0 || score > 1000) return [];
  return (ADMISSION_HISTORY[collegeId] ?? []).filter(record => record.course === course &&
    record.year === "2025–26" && Object.prototype.hasOwnProperty.call(record.scores, category))
    .map(record => ({ year: record.year, round: record.round, cutoff: record.scores[category],
      difference: score - record.scores[category], source: record.source }));
}
