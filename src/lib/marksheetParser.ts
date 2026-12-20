// Deliberately conservative: only recognized subjects and unambiguous numeric
// totals. Never interpret grades, roll numbers, or unrelated numbers as marks.
export interface ImportedMark {
  subject: string;
  marks: string;
  source: string;
}

const aliases: Record<string, string[]> = {
  English: ['english core', 'english language and literature', 'english lang & lit', 'english lang and lit', 'english communicative', 'english elective'],
  Hindi: ['hindi core', 'hindi course a', 'hindi course b', 'hindi a', 'hindi b'],
  Mathematics: ['maths', 'mathematics standard', 'mathematics basic', 'mathematics (standard)', 'mathematics (basic)'],
  'Social Studies': ['social science', 'social studies'],
  Accountancy: ['accounts', 'accountancy'],
  'Business Studies': ['business studies', 'business stud'],
  'Informatics Practices': ['informatics pract', 'informatics practices', 'informatics pracs'],
  'Computer Science': ['computer science', 'computer sci'],
  'Artificial Intelligence': ['artificial intelligence', 'artificial intel'],
  'Physical Education': ['physical education', 'physical edu'],
};
const clean = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const language = ['Hindi', 'Malayalam', 'Sanskrit', 'Tamil', 'French', 'German', 'Bengali', 'Kannada', 'Telugu', 'Urdu', 'Gujarati', 'Marathi', 'Punjabi', 'Odia'];
export const MARKSHEET_LANGUAGES = language;

export function parseMarksheet(text: string, options: readonly string[]): ImportedMark[] {
  const names = options.flatMap(subject => [subject, ...(aliases[subject] || [])].map(label => ({ subject, label: clean(label) })))
    .sort((a, b) => b.label.length - a.label.length);
  const found = new Map<string, ImportedMark>();
  const conflicts = new Set<string>();
  for (const line of text.slice(0, 100_000).split(/\r?\n/)) {
    // Optional official CBSE subject code, followed by subject and marks.
    const normalized = line.trim().replace(/^\d{2,3}\s+/, '');
    const split = normalized.match(/^(.+?)\s+(\d.*)$/);
    if (!split) continue;
    const subject = names.find(n => n.label === clean(split[1]))?.subject;
    if (!subject) continue;
    const suffix = split[2].replace(/\s+[A-E][12Il]?\s*$/i, '').trim();
    let score: number | undefined;
    const ratio = suffix.match(/^(\d{1,3}(?:\.\d+)?)\s*\/\s*(\d{1,3}(?:\.\d+)?)$/);
    if (ratio) {
      const raw = Number(ratio[1]), max = Number(ratio[2]);
      if (max > 0 && max <= 100 && raw <= max) score = Math.round(raw / max * 1000) / 10;
    } else if (/^\d{1,3}(?:\.\d+)?\s*%?$/.test(suffix)) {
      score = Number(suffix.replace('%', '').trim());
    } else {
      const parts = suffix.match(/^(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})$/);
      if (parts && Number(parts[1]) + Number(parts[2]) === Number(parts[3])) score = Number(parts[3]);
    }
    if (score === undefined || !Number.isFinite(score) || score < 0 || score > 100) continue;
    if (found.has(subject) && found.get(subject)?.marks !== String(score)) conflicts.add(subject);
    else found.set(subject, { subject, marks: String(score), source: line.trim().slice(0, 180) });
  }
  return [...found.values()].filter(row => !conflicts.has(row.subject));
}
