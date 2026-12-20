// Deterministic exploration links, not personal eligibility or career-fit rankings.
const normalized = (values: string[]) => new Set(values.map(v => v.trim().toLowerCase()).filter(Boolean));
const overlap = (a: Set<string>, b: Set<string>) => [...a].filter(v => b.has(v)).length;
export type RelatedCareerFields = { title: string; typicalSubjects: string[]; keyExams: string[]; regulatoryBody?: string };
export function relatedCareers<T extends RelatedCareerFields>(details: Record<string, T>, slug: string, limit = 4) {
  const current = details[slug];
  if (!current) return [];
  const subjects = normalized(current.typicalSubjects);
  const exams = normalized(current.keyExams);
  return Object.entries(details)
    .filter(([key]) => key !== slug)
    .map(([key, detail]) => {
      const sharedSubjects = overlap(subjects, normalized(detail.typicalSubjects));
      const sharedExams = overlap(exams, normalized(detail.keyExams));
      const sameRegulator = Boolean(current.regulatoryBody && detail.regulatoryBody && current.regulatoryBody.trim().toLowerCase() === detail.regulatoryBody.trim().toLowerCase());
      return { slug: key, title: detail.title, sharedSubjects, sharedExams, sameRegulator, score: sharedSubjects + sharedExams * 3 + Number(sameRegulator) * 2 };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.slug.localeCompare(b.slug))
    .slice(0, Math.max(0, Math.min(limit, 8)));
}
