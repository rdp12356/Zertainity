export type DraftSubject = { subject: string; marks: string; interest?: "high" | "mid" | "low" };
export type MarksDraft = {
  educationLevel: "after-10th" | "after-12th";
  board: "cbse" | "icse" | "ib";
  activeTab: string;
  class9Marks: DraftSubject[];
  class10Marks: DraftSubject[];
  class11Subjects: DraftSubject[];
  class12Subjects: DraftSubject[];
};

const KEY = "zertainity:marks-draft:v1";
const TTL = 24 * 60 * 60 * 1000;

function validRows(value: unknown, count: number, max: number): value is DraftSubject[] {
  return Array.isArray(value) && value.length === count && value.every(row =>
    row && typeof row.subject === "string" && row.subject.length <= 120 &&
    typeof row.marks === "string" && (row.marks === "" || (/^\d+(\.\d+)?$/.test(row.marks) &&
      Number.isFinite(Number(row.marks)) && Number(row.marks) <= max)) &&
    (row.interest === undefined || ["high", "mid", "low"].includes(row.interest)));
}

export function parseMarksDraft(raw: string, now = Date.now()): MarksDraft | null {
  try {
    if (raw.length > 16000) return null;
    const data = JSON.parse(raw);
    if (!data || !Number.isFinite(data.expiresAt) || data.expiresAt <= now || data.expiresAt > now + TTL) return null;
    const d = data.draft;
    if (!d || !["after-10th", "after-12th"].includes(d.educationLevel) || !["cbse", "icse", "ib"].includes(d.board)) return null;
    if (!(d.educationLevel === "after-10th" ? ["grade9", "grade10"] : ["grade11", "grade12"]).includes(d.activeTab)) return null;
    const max = d.board === "ib" ? 7 : 100;
    if (!validRows(d.class9Marks, 5, max) || !validRows(d.class10Marks, 5, max) ||
      !validRows(d.class11Subjects, 6, max) || !validRows(d.class12Subjects, 6, max)) return null;
    // Copy allowlisted fields only; no OCR file, identity or free-text notes.
    const rows = (r: DraftSubject[]) => r.map(({ subject, marks, interest }) => ({ subject, marks, interest }));
    return { educationLevel: d.educationLevel, board: d.board, activeTab: d.activeTab,
      class9Marks: rows(d.class9Marks), class10Marks: rows(d.class10Marks),
      class11Subjects: rows(d.class11Subjects), class12Subjects: rows(d.class12Subjects) };
  } catch { return null; }
}

export function clearMarksDraft(): void {
  try { sessionStorage.removeItem(KEY); } catch { /* storage can be unavailable */ }
}
export function readMarksDraft(): MarksDraft | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const draft = raw ? parseMarksDraft(raw) : null;
    if (raw && !draft) clearMarksDraft();
    return draft;
  } catch { return null; }
}
export function saveMarksDraft(draft: MarksDraft): boolean {
  try {
    const raw = JSON.stringify({ expiresAt: Date.now() + TTL, draft });
    if (!parseMarksDraft(raw)) return false;
    sessionStorage.setItem(KEY, raw);
    return true;
  } catch { return false; }
}
