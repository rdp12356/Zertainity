# Zertainity — Phase 22 Bookmark Data Preservation Design

**Migration Target:** [20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql)  
**Pre-Phase-22 SHA-256:** `47285E2451B545486CB615BFF00C43019277B8078091E4403FCCEC492C467754` (`14,919` bytes)  
**Phase-22 Hardened SHA-256:** `16CF314350C7BA2A21A085431678E3E66C087F72C707440F41226938D1EB49CC` (`36,672` bytes)

---

## 1. Deterministic Resolution Rules (Part 1 — Before FK Drop / Column Mutation)

Inside a single atomic transaction (`BEGIN; ... COMMIT;`), Part 1 constructs transaction-scoped temporary lookup tables (`pg_temp._p22_canonical_slugs` with `108` canonical slugs and `pg_temp._p22_name_to_slug` with `128` verified lowercase name/alias mappings from `CAREER_ROLE_DETAILS`, `CAREER_SLUG_BY_LIST_NAME`, and `20260425161801`) plus `pg_temp._p22_career_id_map` indexed by `lower(btrim(public.careers.id::text))`:

1. **Row-by-row resolution prior to DDL:** Every row of `public.user_saved_careers` (addressed by `ctid`) is resolved into `pg_temp._p22_usc_resolution` before dropping any FK or mutating `career_id`.
2. **`public.careers(id::text)` matches (UUID or `car-*` legacy IDs):** Resolves strictly through `careers.slug` (when present & canonical), `careers.name`, or `careers.title` against `_p22_canonical_slugs` / `_p22_name_to_slug` — never via unverified regex guessing.
3. **Pre-existing slug values:** Lowercase-trimmed valid kebab-case slugs (`^[a-z0-9]+(?:-[a-z0-9]+)*$`, excluding UUIDs and `^car-`) are preserved deterministically (supporting known slugs and retired catalogue bookmarks).
4. **No silent data loss / fail-loud invariants (`RAISE EXCEPTION`):**
   - NULL or blank identifiers -> fails loudly.
   - Conflicting non-empty `career_id` and `career_slug` -> fails loudly.
   - Orphaned UUID or orphaned `car-*` (absent from `public.careers`) -> fails loudly.
   - `career_id` referencing a `public.careers` row with an uncatalogued/unmapped name/title/slug -> fails loudly.
   - Unmappable non-slug values -> fails loudly.
   - Any post-resolution `(user_id, final_slug)` collision -> fails loudly rather than deleting bookmarks silently.

---

## 2. Post-Migration Validation Assertions (Part 3)

Part 3 additionally asserts inside the transaction before `COMMIT`:
- `public.careers.id` type is strictly `uuid`.
- `public.user_saved_careers.career_slug` type is strictly `text` and legacy `career_id` no longer exists.
- `0` foreign keys remain referencing `public.careers`.
- `0` rows in `public.user_saved_careers` contain NULL, blank, uppercase, UUID-shaped, `^car-`, or non-kebab `career_slug` values.
