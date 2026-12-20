import type { CareerMatch, CollegeProfile, CollegeRecommendation, CourseRecommendation } from "./types";
import type { NormalizedSubject } from "./normalization";
import { VERIFIED_COLLEGES } from "./config";

// Normalize recognized degree spellings, not arbitrary substrings or related fields.
function courseKey(title: string): string {
  return title.toLowerCase()
    .replace(/\bbachelor of computer applications\b/g, "bca")
    .replace(/\bbachelor of business administration\b/g, "bba")
    .replace(/\bbachelor of commerce\b/g, "bcom")
    .replace(/\bbachelor of design\b/g, "bdes")
    .replace(/\bbachelor of technology\b/g, "btech")
    .replace(/\b(b|m)\s*\.?\s*(tech|sc|com|des|arch|e|a)\b/g, "$1$2")
    .replace(/\b([bm])\s*\.\s*(ca|ba)\b/g, "$1$2")
    .replace(/\bcomputer science (?:and|&) engineering\b|\bcse\b/g, "computer science")
    .replace(/\bhonou?rs\b|\bhons\b/g, "")
    .replace(/\b\d+\s*[- ]?\s*year\s+integrated\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .replace(/^(\w+) \1$/, "$1");
}

function isPostgraduate(title: string): boolean {
  return /^(?:mtech|msc|mcom|mdes|march|mca|mba|ma|md|ms|mphil|m phil|phd|ph d|pgd|pgp|llm|mpp|master|postgraduate|post graduate|doctoral|doctor of philosophy)\b/.test(courseKey(title));
}

// Generic undergraduate degrees can lead to named specializations. A specific
// specialization must match the actual catalogue entry, not another field.
const GENERIC_DEGREES = new Set(["btech", "be", "bsc", "bcom", "ba", "bdes", "bba", "bca", "barch", "ba llb", "bba llb"]);
function matchesCourse(request: string, offering: string): boolean {
  const key = courseKey(request);
  const actual = courseKey(offering);
  if (!key || !actual) return false;
  if (key === actual) return true;
  if (!GENERIC_DEGREES.has(key)) return false;
  // Do not treat integrated law degrees as ordinary BA/BBA specializations.
  if ((key === "ba" || key === "bba") && actual.startsWith(key + " llb")) return false;
  return actual.startsWith(key + " ");
}

export function deriveCourseRecommendations(
  topCareers: CareerMatch[],
  maxCourses = 8
): CourseRecommendation[] {
  const courseMap = new Map<string, CourseRecommendation>();

  for (const career of topCareers) {
    for (const course of career.recommended_courses || []) {
      // This report is designed for school students, not graduate applicants.
      if (isPostgraduate(course)) continue;
      const key = courseKey(course);
      if (!key) continue;
      const existing = courseMap.get(key);
      if (!existing) {
        courseMap.set(key, { course, based_on_careers: [career.career] });
      } else if (!existing.based_on_careers.includes(career.career)) {
        existing.based_on_careers.push(career.career);
      }
    }
  }
  return [...courseMap.values()].slice(0, maxCourses);
}

type CollegeMatchContext = { seniorSecondary: boolean; subjects: NormalizedSubject[] };

export function matchVerifiedColleges(
  courses: CourseRecommendation[],
  _topCareers: CareerMatch[],
  colleges: CollegeProfile[] = VERIFIED_COLLEGES,
  context?: CollegeMatchContext
): CollegeRecommendation[] {
  const matches: Array<{ college: CollegeRecommendation; firstMatch: number; index: number }> = [];
  const transcript = context?.subjects.filter(s => s.raw_name.trim().toLowerCase() !== "overall percentage") ?? [];
  const suppliedNames = new Set(transcript.map(s => s.raw_name.trim().toLowerCase()));
  colleges.forEach((college, index) => {
    const matchedCourses: string[] = [];
    const reasons: string[] = [];
    const programmeEvidence: NonNullable<CollegeRecommendation["programme_evidence"]> = [];
    let firstMatch = Number.POSITIVE_INFINITY;
    for (const offering of college.courses) {
      if (isPostgraduate(offering)) continue;
      const position = courses.findIndex(rc => !isPostgraduate(rc.course) && matchesCourse(rc.course, offering));
      if (position < 0 || matchedCourses.includes(offering)) continue;
      const evidence = college.programme_evidence?.[offering];
      // Only screen against published subject prerequisites when a senior
      // transcript exists. A match still does not establish admission eligibility.
      if (context?.seniorSecondary && transcript.length > 0 && evidence?.required_any_subject?.length &&
          !evidence.required_any_subject.some(subject => suppliedNames.has(subject.toLowerCase()))) continue;
      matchedCourses.push(offering);
      firstMatch = Math.min(firstMatch, position);
      reasons.push(`Catalogue programme aligned with ${courses[position].course}; confirm current admission criteria.`);
      if (evidence) programmeEvidence.push({ course: offering, source_url: evidence.source_url, admission_note: evidence.admission_note, checked_on: evidence.checked_on });
    }
    if (!matchedCourses.length) return;
    matches.push({
      college: {
        id: college.id,
        name: college.name,
        location: college.location,
        website: college.website,
        matched_courses: matchedCourses,
        match_reasons: reasons,
        programme_evidence: programmeEvidence,
      },
      firstMatch,
      index,
    });
  });
  // Course relevance takes priority over unverified rankings or ratings.
  return matches.sort((a, b) => a.firstMatch - b.firstMatch ||
    b.college.matched_courses.length - a.college.matched_courses.length || a.index - b.index)
    .map(item => item.college);
}
