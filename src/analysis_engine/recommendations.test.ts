import { assessCareer, toAnalysisSubjects } from "@/lib/assessmentEngine";
import { deriveCourseRecommendations, matchVerifiedColleges } from "./recommendations";
import { normalizeSubject } from "./normalization";
import { VERIFIED_COLLEGES } from "./config";
import { validateAnalysisInput } from "./validation";
import type { CareerMatch, CollegeProfile, CourseRecommendation } from "./types";

const course = (name: string): CourseRecommendation => ({ course: name, based_on_careers: ["Example career"] });
const college = (id: string, offerings: string[]): CollegeProfile => ({ id, name: id, location: "Example", courses: offerings });
const career = (name: string, courses: string[]) => ({ career: name, recommended_courses: courses }) as CareerMatch;

test("explicit degree aliases match without conflating related specializations", () => {
  const result = matchVerifiedColleges([course("B.Tech Computer Science"), course("BA LLB (5-Year Integrated)")], [], [
    college("correct", ["B.Tech CSE", "BA LLB (Hons)", "B.Tech Mechanical Engineering"]),
    college("wrong", ["B.Tech Computer Science and Mathematics", "LLM", "BA History"]),
  ]);
  expect(result.map(x => x.id)).toEqual(["correct"]);
  expect(result[0].matched_courses).toEqual(["B.Tech CSE", "BA LLB (Hons)"]);
});

test("generic undergraduate degrees match explicit specializations without matching longer degree names", () => {
  const result = matchVerifiedColleges([course("B.Com (Hons)"), course("BA")], [], [
    college("correct", ["B.Com (Honours) Finance", "BA History", "BA LLB (Hons)"]),
    college("wrong", ["M.Com Finance", "MBA", "B.Computer Engineering"]),
  ]);
  expect(result.map(x => x.id)).toEqual(["correct"]);
  expect(result[0].matched_courses).toEqual(["B.Com (Honours) Finance", "BA History"]);
});

test("course options deduplicate recognized aliases and exclude standalone postgraduate programmes", () => {
  const result = deriveCourseRecommendations([
    career("Software", ["BCA", "MCA", "M.Tech CSE", "B.Tech CSE"]),
    career("Developer", ["Bachelor of Computer Applications (Honours)", "B.Tech Computer Science", "M.Phil Psychology"]),
  ]);
  expect(result).toEqual([
    { course: "BCA", based_on_careers: ["Software", "Developer"] },
    { course: "B.Tech CSE", based_on_careers: ["Software", "Developer"] },
  ]);
  expect(matchVerifiedColleges([course("MBA")], [], [college("p", ["MBA", "MBA Finance"])] )).toEqual([]);
});

test("college candidates prioritize course order and breadth, not unverified rank", () => {
  const result = matchVerifiedColleges([course("BCA"), course("B.Com (Hons)")], [], [
    { ...college("lower", ["B.Com (Hons)"]), rating: 5, rank: "First" },
    college("relevant", ["BCA (Hons)", "B.Com (Hons)"]),
    college("single", ["BCA"]),
  ]);
  expect(result.map(x => x.id)).toEqual(["relevant", "single", "lower"]);
  expect(result[2].rating).toBeUndefined();
  expect(result[2].rank).toBeUndefined();
});

test("Rajagiri BCA checks published optional subjects without inferring admission from marks", () => {
  const profile = VERIFIED_COLLEGES.filter(c => c.id === "rajagiri-rcss");
  const subjects = (names: string[]) => names.map(name => normalizeSubject({ name, marks: 85, max_marks: 100 }));
  const candidates = (names: string[], seniorSecondary = true) =>
    matchVerifiedColleges([course("BCA")], [], profile, { seniorSecondary, subjects: subjects(names) });
  expect(candidates(["English", "History"])).toEqual([]);
  expect(candidates(["English", "Artificial Intelligence"])).toEqual([]);
  const match = candidates(["English", "Informatics Practices"]);
  expect(match[0].matched_courses).toEqual(["BCA (Hons)"]);
  expect(match[0].programme_evidence?.[0].source_url).toBe("https://rajagiri.edu/admission-process/bca-hons");
  expect(candidates(["Overall percentage"])).toHaveLength(1);
  expect(candidates(["English", "History"], false)).toHaveLength(1);
});

test("analysis rejects prototype keys and non-finite marks", () => {
  for (const name of ["__proto__", "constructor", "toString"]) {
    expect(validateAnalysisInput({ schema_version: "1.0", student: { grade: 12 }, subjects: [{ name, marks: 85, max_marks: 100 }] }).valid).toBe(false);
  }
  expect(validateAnalysisInput({ schema_version: "1.0", student: { grade: 12 }, subjects: [{ name: "English", marks: 85, max_marks: Infinity }] }).valid).toBe(false);
  expect(validateAnalysisInput({ schema_version: "1.0", student: { grade: 12 }, subjects: [{ name: "English", marks: 85, max_marks: 100 }], interests: JSON.parse('{"__proto__":80}') }).valid).toBe(false);
});

test("empty optional rows never lower the current or historical academic average", () => {
  const subjects = [
    { subject: "English", marks: 89 }, { subject: "Economics", marks: 87 },
    { subject: "Accountancy", marks: 94 }, { subject: "Business Studies", marks: 91 },
    { subject: "Informatics Practices", marks: 96 }, { subject: "", marks: "" },
  ];
  const report = assessCareer({
    grade: 12, subjectRows: subjects, previousSubjectRows: subjects.map((s, i) => i < 5 ? { ...s, marks: Number(s.marks) - 5 } : s),
  }).rawAnalysis!;
  expect(report.academic_analysis?.overall_percentage).toBe(91.4);
  expect(report.subject_analysis).toHaveLength(5);
  expect(report.trend_analysis.overall_change).toBe(5);
  expect(toAnalysisSubjects([{ subject: "English", marks: 0 }, { subject: "Physics", marks: "" }, { subject: "", marks: 0 }])).toEqual([{ name: "English", marks: 0, max_marks: 100, interest: undefined }]);
});
