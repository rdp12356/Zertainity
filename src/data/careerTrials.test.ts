import { CAREER_TRIAL_SLUGS, getCareerTrial } from "./careerTrials";
import { getCareerDetailBySlug } from "./careerRoleDetails";

test("every authored activity has a valid existing career guide and a bounded rubric", () => {
  expect(CAREER_TRIAL_SLUGS).toHaveLength(14);
  for (const slug of CAREER_TRIAL_SLUGS) {
    expect(getCareerDetailBySlug(slug)).toBeDefined();
    const trial = getCareerTrial(slug)!;
    expect(trial.minutes).toBeGreaterThanOrEqual(10);
    expect(trial.minutes).toBeLessThanOrEqual(30);
    expect(trial.steps).toHaveLength(3);
    expect(trial.rubric).toHaveLength(3);
    expect(new Set(trial.steps).size).toBe(3);
    expect(new Set(trial.rubric).size).toBe(3);
  }
});
test("missing and inherited names are not activities", () => {
  for (const slug of [null, undefined, "", "not-a-career", "__proto__", "constructor", "toString"]) expect(getCareerTrial(slug)).toBeUndefined();
});
