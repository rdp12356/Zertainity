import { analyzeStudentProfile, type AnalysisInput, matchVerifiedColleges } from "./index";
import { buildInterestsFromSubjectRows } from "@/lib/assessmentEngine";

function run(marks: Record<string, number>, grade = 12, hobbies = "") {
  const subjects = Object.entries(marks).map(([name, marks], i) => ({
    name, marks, max_marks: 100, interest: ["high", "mid", "low"][i % 3],
  }));
  const input: AnalysisInput = {
    schema_version: "1.0", student: { grade, education_level: grade === 10 ? "after-10th" : "after-12th" },
    subjects, interests: buildInterestsFromSubjectRows(subjects.map(s => ({ ...s, subject: s.name })), hobbies),
  };
  return analyzeStudentProfile(input);
}
const commerce = { English:87, Economics:81, Accountancy:90, "Business Studies":85, "Informatics Practices":94, Mathematics:79 };
test("Commerce does not get medical or engineering matches from English or maths alone", () => {
  const report = run(commerce, 12, "I enjoy entrepreneurship, programming and school debates.");
  expect(report.career_matches[0].category).not.toBe("Design");
  expect(report.career_matches.length).toBeGreaterThan(0);
  expect(report.career_matches.map(m => m.category)).not.toContain("Medical");
  expect(report.career_matches.map(m => m.category)).not.toContain("Engineering");
  expect(report.career_matches.some(m => ["Aviation", "Maritime"].includes(m.category))).toBe(false);
  expect(report.career_matches.some(m => m.category === "Finance")).toBe(true);
  expect(JSON.stringify(report.course_recommendations)).not.toMatch(/MBBS|B\.Tech|M\.Tech/);
  expect(report.college_recommendations.flatMap(c => c.matched_courses).join(" ")).not.toMatch(/B\.Tech|MBBS/);
  expect(report.career_matches).toEqual(run(commerce, 12, "I enjoy entrepreneurship, programming and school debates.").career_matches);
});
test("medical options remain available with PCB and absent with incomplete prerequisites", () => {
  const pcb = {English:78, Biology:98, Chemistry:96, Physics:94, Psychology:70};
  expect(run(pcb).career_matches.map(m=>m.career)).toContain("Doctor (MBBS)");
  expect(run({...pcb, Chemistry:35}).career_matches.some(m=>m.category==="Medical")).toBe(false);
  expect(run({English:99, Physics:97, Chemistry:98, Mathematics:96, "Computer Science":91}).career_matches.some(m=>m.category==="Medical")).toBe(false);
});
test("Humanities keeps relevant paths without invented STEM prerequisites", () => {
  const result = run({English:95, History:89, Geography:87, "Political Science":94, "Legal Studies":92});
  expect(result.career_matches.some(m=>["Legal","Government"].includes(m.category))).toBe(true);
  expect(result.career_matches.some(m=>["Engineering","Medical"].includes(m.category))).toBe(false);
});
test("Class 10 stream guidance and overall-only quiz remain usable", () => {
  expect(run({English:87,Science:86,Mathematics:89,"Social Studies":81,Hindi:72},10).recommended_streams?.length).toBeGreaterThan(0);
  expect(run({"Overall percentage":83}).career_matches.length).toBeGreaterThan(0);
});
test("unrelated colleges are not inserted when there is no matching course", () => {
  expect(matchVerifiedColleges([], [])).toEqual([]);
});
test("English alone cannot establish a specialist match, and course lists stay empty", () => {
  const result = run({English:99});
  expect(result.career_matches).toHaveLength(0);
  expect(result.course_recommendations).toHaveLength(0);
  expect(result.college_recommendations).toHaveLength(0);
});
test("PCM retains engineering options and does not infer biology", () => {
  const result = run({English:75, Physics:96, Chemistry:94, Maths:99, "Computer Science":88});
  expect(result.career_matches.some(m => m.category === "Engineering")).toBe(true);
  expect(result.career_matches.some(m => m.category === "Medical")).toBe(false);
});
