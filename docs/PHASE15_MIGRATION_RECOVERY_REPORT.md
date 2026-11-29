# Zertainity — Phase 15 Migration Recovery Report

**Project**: Zertainity (`lsnhzyknfuufscnpixve`, `ap-northeast-1`, Org `wlcetelcbojoredfdyvy`)  
**Scope**: Recovery audit of the 10 remote-only migrations (`20261025202854` – `20261027051607`) present in production `supabase_migrations.schema_migrations` but missing from local `supabase/migrations/`.  
**Attribution**: Original Idea & Concept: Viney Ragesh; Development, Modifications, Implementation & Engineering: Johan Manoj.

---

## 1. Investigation Summary

- **Git & Local Search** (`git log --all -- "*202610*"`, branch scan across 25 local & 20 remote-tracking branches, stash list, `archive/`, local `supabase/migrations/`): **0 matches** — these 10 migrations were never committed to any Git branch on this clone (`SOURCE NOT FOUND` in Git).
- **Production Read-Only Catalog Recovery** (`supabase db query --linked` querying `supabase_migrations.schema_migrations`): All 10 rows contain complete verbatim SQL statements in the `statements` array column (`stmt_count = 1`), recorded with `created_by = rdp12356@outlook.com`.
- **Cross-Verification Against Live Schema (`prod-schema-inventory.json`)**: Every function, table, RLS policy, constraint, grant, trigger, and view created or altered by these 10 SQL scripts matches live `pg_catalog` / `pg_policies` / `pg_trigger` on `lsnhzyknfuufscnpixve`.

---

## 2. Recovery Matrix (All 10 October Migrations)

| Version | Migration Name | Exact Body Recovered? | Recovery Source | Complete & Verified? | Classification | Recovery Artifact & Next Action |
|---|---|---|---|---|---|---|
| `20261025202854` | `lock_down_public_education_data_and_destructive_rpc` | Yes | `schema_migrations.statements[1]` + `pg_policies`/`pg_proc` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261025202854](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261025202854_lock_down_public_education_data_and_destructive_rpc.sql) — Promote to `supabase/migrations/` once approved |
| `20261025203644` | `create_token_scoped_shared_assessment_rpc` | Yes | `schema_migrations.statements[1]` + `pg_proc` | Yes (verified live; superseded body in `20261026144606`) | `EXACT SOURCE RECOVERED` | [20261025203644](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261025203644_create_token_scoped_shared_assessment_rpc.sql) — Promote to `supabase/migrations/` |
| `20261025203827` | `lock_down_audit_activity_and_size_rpcs` | Yes | `schema_migrations.statements[1]` + `pg_proc`/`pg_policies` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261025203827](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261025203827_lock_down_audit_activity_and_size_rpcs.sql) — Promote to `supabase/migrations/` |
| `20261025204316` | `restrict_shared_assessment_enumeration` | Yes | `schema_migrations.statements[1]` + `pg_policies` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261025204316](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261025204316_restrict_shared_assessment_enumeration.sql) — Promote to `supabase/migrations/` |
| `20261026123759` | `lock_admin_bootstrap_and_private_saved_careers` | Yes | `schema_migrations.statements[1]` + `pg_policies`/`pg_proc` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261026123759](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261026123759_lock_admin_bootstrap_and_private_saved_careers.sql) — Promote to `supabase/migrations/` |
| `20261026130151` | `limit_privileged_role_changes_and_harden_function_paths` | Yes | `schema_migrations.statements[1]` + `pg_proc`/`pg_policies` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261026130151](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261026130151_limit_privileged_role_changes_and_harden_function_paths.sql) — Promote to `supabase/migrations/` |
| `20261026143602` | `durable_ai_api_rate_limits` | Yes | `schema_migrations.statements[1]` + `pg_class`/`pg_proc` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261026143602](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261026143602_durable_ai_api_rate_limits.sql) — Promote; reconcile with Nov `rate_limit_log` |
| `20261026144606` | `limit_public_settings_and_historic_share_names` | Yes | `schema_migrations.statements[1]` + `pg_proc`/`pg_policies` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261026144606](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261026144606_limit_public_settings_and_historic_share_names.sql) — Promote to `supabase/migrations/` |
| `20261026175525` | `verified_studio_admin_entitlements` | Yes | `schema_migrations.statements[1]` + `pg_class`/`pg_trigger` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261026175525](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261026175525_verified_studio_admin_entitlements.sql) — Review allowlist emails before staging push |
| `20261027051607` | `handoff_remediation_20261027` | Yes | `schema_migrations.statements[1]` + `pg_proc`/`pg_policies` | Yes (verified live) | `EXACT SOURCE RECOVERED` | [20261027051607](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/docs/recovered-migrations-202610/20261027051607_handoff_remediation_20261027.sql) — Restores `admin_update_profile_audited` & `owner_replace_user_role` |

---

## 3. Recommended Next Actions (Pending Owner Authorization)

1. Approve copying the 10 verbatim files from `docs/recovered-migrations-202610/` into `supabase/migrations/` (preserving exact version timestamps `20261025202854`–`20261027051607` so existing `supabase/migrations/20261128*` remain untouched and chronologically ordered after `20261027051607`).
2. Review `admin_email_entitlements` seed emails in `20261026175525` before applying to `zertainity-staging` (non-existent staging users are unaffected by `AFTER INSERT OR UPDATE` trigger until confirmed, and backfill skips absent auth rows).
3. Run `supabase migration list --linked` (read-only check) once added to confirm all 40 (`202510*`–`20261027*`) versions match production cleanly, leaving only the 3 `20261128*` migrations pending.
