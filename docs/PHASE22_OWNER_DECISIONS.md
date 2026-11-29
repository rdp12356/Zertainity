# Zertainity — Phase 22 Owner Decisions Required

This packet summarizes owner decisions required before remote CI execution, staging provisioning, or any migration rollout.

---

## 1. Remote CI PostgreSQL Execution Authorization

- **Decision Needed:** Authorize committing and pushing [.github/workflows/pg-migration-validation.yml](file:///C:/Users/Johan%20Manoj/.gemini/antigravity/scratch/zertainity/.github/workflows/pg-migration-validation.yml) (plus the updated migration and validation scripts) on `chore/deps/eslint-10-migration` or running `workflow_dispatch` on GitHub Actions (`ubuntu-latest`) to execute real PostgreSQL 17 validation.
- **Why Required:** This Windows workstation has no Docker, WSL distro, or local PostgreSQL binary (`NOT_FOUND`). Real PostgreSQL execution has therefore **not** occurred yet.

## 2. Production `user_saved_careers` Legacy Bookmark Policy (If Any Orphan/Unmapped Rows Exist)

- **Decision Needed:** Confirm whether Phase 22's **fail-loud (`RAISE EXCEPTION`)** policy on orphaned UUIDs, unmapped `car-*` IDs, or `(user_id, career_slug)` collisions should remain strict (requiring explicit SQL triage before migration), rather than adding an automated quarantine/archive table or deterministic merge rule.
- **Current Choice:** Strictly fail loudly so zero student bookmarks are ever silently modified or discarded.

## 3. Staging Provisioning Gate

- **Decision Needed:** After CI PostgreSQL validation passes cleanly, authorize creating `zertainity-staging` (organization `wlcetelcbojoredfdyvy`, region `ap-south-1`) and running clean-install migration + Edge Function end-to-end verification before touching production (`lsnhzyknfuufscnpixve`).
