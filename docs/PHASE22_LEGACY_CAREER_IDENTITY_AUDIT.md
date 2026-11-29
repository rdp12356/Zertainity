# Zertainity — Phase 22 Legacy Career Identity Audit

**Branch / HEAD:** `chore/deps/eslint-10-migration` @ `aaeadf7`  
**Audit Scope:** Historical semantics of `public.user_saved_careers.career_id`, `public.careers.id`, static catalogue slugs, and live read-only production `public.careers` catalog rows (`lsnhzyknfuufscnpixve`).

---

## 1. Historical Semantics Trace (`git log` + Migrations)

| Artifact / Commit | Date | Schema / Code Reality | Semantic Meaning of `career_id` |
|---|---|---|---|
| [20260423000002_create_careers_table.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20260423000002_create_careers_table.sql) | 2026-04-23 | `id text PRIMARY KEY DEFAULT gen_random_uuid()::text`, `name`, `title`, `slug`, `category`, `salary`, `demand`, `education` | `careers.id` stores stringified UUIDs when omitted on `INSERT` |
| [20260425161801_clean_and_seed_verified_data.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20260425161801_clean_and_seed_verified_data.sql) | 2026-04-25 | `INSERT INTO careers (name, category, demand, education, official_source_url) VALUES ...` (13 rows; `slug` omitted / NULL) | Generated 13 UUID `text` IDs in `public.careers` |
| Commit `695b840` ([20260731000000](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20260731000000_create_careers_table.sql) & [20260731080033](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20260731080033_create_user_saved_careers_table.sql) & `Admin.tsx:435`) | 2026-07-31 | `Admin.tsx` generated `id = \`car-\${Date.now().toString().slice(-4)}\``; `user_saved_careers` created `career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE` | Intended FK to `public.careers(id)` (`uuid` text or `car-*` Admin ID) |
| Commit `b9b6bb2` (`src/hooks/useSavedCareers.ts`) | 2026-08-14 | Hook queried `.select("career_id, created_at, careers(slug, name, category)")` and wrote `{ user_id, career_id: slug }` using frontend kebab-case slugs | Wrote frontend canonical slugs (`software-engineer`) directly into `career_id` |
| [careerRoleDetails.ts](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/data/careerRoleDetails.ts) & [src/data/career_details/](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/src/data/career_details/technology.ts) | Current | `CAREER_ROLE_DETAILS` defines `108` unique kebab-case canonical slugs; `CAREER_SLUG_BY_LIST_NAME` defines `37` explicit list-name aliases | Authoritative canonical student-facing career identities |

---

## 2. Production `public.careers` Catalogue Verification (Read-Only, Zero PII)

Executed read-only query `SELECT id, name, category FROM public.careers ORDER BY name;` against linked project `lsnhzyknfuufscnpixve`. Every one of the **13** production career rows maps **1-to-1** to an authoritative `CAREER_ROLE_DETAILS` slug:

| Production `public.careers.id` (`uuid`) | Production `name` | Match Source | Authoritative Canonical `career_slug` |
|---|---|---|---|
| `88c454a5-a046-4cf8-974e-f73a89186cd4` | `Architect` | Exact `listName` | `architect` |
| `3a097f2c-7fbd-43cb-aaa9-c1d210716d50` | `Blockchain Developer` | Exact `listName` | `blockchain-developer` |
| `22faaefd-0c7a-40e4-9001-3b2ddbcbd1d0` | `Chartered Accountant (CA)` | Exact `listName` / alias | `chartered-accountant-ca` |
| `c8296427-4240-48cc-9d14-e53beee59771` | `Commercial Pilot` | Exact `listName` | `commercial-pilot` |
| `a996b1af-8fe0-4042-9a41-705e2cb4029e` | `Cybersecurity Analyst` | Exact `listName` | `cybersecurity-analyst` |
| `d2ccc007-a60c-4856-a941-b6ba9e88eccd` | `Data Scientist` | Exact `listName` / alias | `data-scientist` |
| `9256b56e-bf67-4836-9f06-7ff4e67be24a` | `Digital Marketing Specialist` | Seed alias (`20260425161801`) | `digital-marketing-manager` |
| `b5f62e7e-616e-45c2-a097-dc3debe67d5a` | `Full Stack Web Developer` | Seed alias (`20260425161801`) | `full-stack-developer` |
| `120bb4b0-65f3-4c1f-9e29-54f5f24efce8` | `IAS Officer (Civil Services)` | Seed alias (`20260425161801`) | `civil-services-ias-ips-ifs` |
| `ed2c5b7d-a317-4825-81b1-43ce4cd0b463` | `Investment Banker` | Exact `listName` / alias | `investment-banker` |
| `4e6d7197-ba4b-4587-b4fc-8fb9397ca82d` | `Management Consultant` | Exact `listName` | `management-consultant` |
| `fc03f7db-fc7b-4e21-abfe-a7024b40bbd7` | `Medical Doctor (MBBS)` | Seed alias (`20260425161801`) | `doctor-mbbs` |
| `77eb5085-6183-450b-8ed3-8bc6092775db` | `Software Development Engineer (SDE)` | Seed alias (`20260425161801`) | `software-engineer` |

---

## 3. Resolution Verdict for Legacy `career_id` Values

Prior to Phase 22, [20261129000000_reconcile_careers_and_saved_careers_schema.sql](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql) simply executed `RENAME COLUMN career_id TO career_slug`, which would leave any FK-compliant UUID or `car-*` value sitting inside `career_slug` as a broken non-slug string.

Phase 22 replaces naive column renaming with deterministic pre-drop lookup across `108` canonical slugs and `128` lowercase `(name/alias -> canonical_slug)` mappings before any FK drop, column rename, or column removal occurs.
