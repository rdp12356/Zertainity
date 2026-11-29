import { COMPREHENSIVE_CAREERS } from "@/data/careersCatalog";
import { CAREER_ROLE_DETAILS, CAREER_SLUG_BY_LIST_NAME } from "@/data/careerRoleDetails";

export interface SavedCareerItem {
  id: string;
  slug: string;
  title: string;
  category: string;
  saved_at: string;
  isKnownSlug: boolean;
}

export interface SavedCareerDbRow {
  id?: string;
  career_slug: string;
  created_at?: string | null;
}

export const GUEST_SAVED_CAREERS_KEY = "zertainity_saved_careers";
export const USER_SAVED_CAREERS_PREFIX = "zertainity_saved_careers:";

const CATALOG_BY_NAME_LOWER = new Map(
  COMPREHENSIVE_CAREERS.map((c) => [c.name.toLowerCase(), c])
);

const CATALOG_BY_SLUG = new Map<string, { name: string; category: string }>();
for (const entry of COMPREHENSIVE_CAREERS) {
  const mappedSlug = CAREER_SLUG_BY_LIST_NAME[entry.name];
  if (mappedSlug) {
    CATALOG_BY_SLUG.set(mappedSlug.toLowerCase(), { name: entry.name, category: entry.category });
  }
}

export function normalizeCareerSlug(slugOrTitle: string): string {
  const trimmed = String(slugOrTitle ?? "").trim();
  if (!trimmed) return "";

  const mappedAlias =
    CAREER_SLUG_BY_LIST_NAME[trimmed] ??
    Object.entries(CAREER_SLUG_BY_LIST_NAME).find(
      ([listName]) => listName.toLowerCase() === trimmed.toLowerCase()
    )?.[1];

  if (mappedAlias) {
    return mappedAlias.toLowerCase();
  }

  return trimmed
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
}

function humanizeSlug(slug: string): string {
  if (!slug) return "Saved Career";
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * Resolves display metadata for a canonical career slug against the static
 * verified catalogue without querying `public.careers.slug`. Unknown or
 * retired slugs are preserved cleanly with a human-readable fallback title.
 */
export function resolveCareerMetadata(
  slugOrTitle: string,
  fallback?: { title?: string; category?: string }
): { slug: string; title: string; category: string; isKnownSlug: boolean } {
  const slug = normalizeCareerSlug(slugOrTitle);
  const detail = slug ? CAREER_ROLE_DETAILS[slug] : undefined;
  const catalogMatch =
    (slug ? CATALOG_BY_SLUG.get(slug) : undefined) ??
    (fallback?.title ? CATALOG_BY_NAME_LOWER.get(fallback.title.trim().toLowerCase()) : undefined);

  if (detail) {
    return {
      slug,
      title: catalogMatch?.name || detail.listName || detail.title,
      category: catalogMatch?.category || detail.listName || fallback?.category?.trim() || "Career Path",
      isKnownSlug: true,
    };
  }

  if (catalogMatch) {
    return {
      slug,
      title: catalogMatch.name,
      category: catalogMatch.category,
      isKnownSlug: true,
    };
  }

  return {
    slug,
    title: fallback?.title?.trim() || humanizeSlug(slug),
    category: fallback?.category?.trim() || "Saved Career",
    isKnownSlug: false,
  };
}

export function getSavedCareersStorageKey(userId: string | null): string {
  return userId ? `${USER_SAVED_CAREERS_PREFIX}${userId}` : GUEST_SAVED_CAREERS_KEY;
}

export function mapDbRowToSavedCareer(row: SavedCareerDbRow): SavedCareerItem | null {
  const slug = normalizeCareerSlug(row.career_slug);
  if (!slug) return null;
  const resolved = resolveCareerMetadata(slug);
  return {
    id: row.id || slug,
    slug: resolved.slug,
    title: resolved.title,
    category: resolved.category,
    saved_at: row.created_at || new Date().toISOString(),
    isKnownSlug: resolved.isKnownSlug,
  };
}

export function deduplicateSavedCareers(items: SavedCareerItem[]): SavedCareerItem[] {
  const seen = new Map<string, SavedCareerItem>();
  for (const item of items) {
    const key = normalizeCareerSlug(item.slug || item.title);
    if (!key) continue;
    if (!seen.has(key)) {
      seen.set(key, { ...item, slug: key });
    }
  }
  return Array.from(seen.values());
}
