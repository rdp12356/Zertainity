import { clearMarksDraft, parseMarksDraft, readMarksDraft, saveMarksDraft, type MarksDraft } from "./assessmentDraft";
const row = () => ({ subject: "Mathematics", marks: "78.5", interest: "high" as const });
const draft: MarksDraft = { educationLevel: "after-10th", board: "cbse", activeTab: "grade10",
  class9Marks: Array.from({ length: 5 }, row), class10Marks: Array.from({ length: 5 }, row),
  class11Subjects: Array.from({ length: 6 }, row), class12Subjects: Array.from({ length: 6 }, row) };
afterEach(clearMarksDraft);
test("draft round-trip, deletion, no extra fields", () => {
  expect(saveMarksDraft(draft)).toBe(true);
  expect(readMarksDraft()).toEqual(draft);
  expect(parseMarksDraft(JSON.stringify({ expiresAt: Date.now() + 10000, draft: {...draft, interests:"private essay"} }))).toEqual(draft);
  clearMarksDraft();
  expect(readMarksDraft()).toBeNull();
});
test("rejects expired or malformed data and wrong exam board scale", () => {
  expect(parseMarksDraft(JSON.stringify({ expiresAt: Date.now() - 1, draft }))).toBeNull();
  expect(parseMarksDraft(JSON.stringify({ expiresAt: Date.now() + 10000, draft: {...draft, board:"ib"} }))).toBeNull();
  expect(parseMarksDraft(JSON.stringify({ expiresAt: Date.now() + 10000, draft: {...draft, activeTab:"grade12"} }))).toBeNull();
  expect(parseMarksDraft("invalid")).toBeNull();
});
