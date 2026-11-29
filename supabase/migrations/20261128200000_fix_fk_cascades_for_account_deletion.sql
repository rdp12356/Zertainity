-- ─────────────────────────────────────────────────────────────────────────────
-- Fix foreign key cascades that would block auth.admin.deleteUser()
--
-- Several tables reference auth.users(id) WITHOUT an ON DELETE clause,
-- meaning PostgreSQL defaults to NO ACTION / RESTRICT — blocking user deletion.
--
-- Desired target state:
--   1. public.suspended_users.suspended_by       → ON DELETE SET NULL
--   2. public.site_settings.updated_by           → ON DELETE SET NULL
--   3. public.analysis_configurations.created_by → ON DELETE SET NULL
--   4. public.analysis_results.user_id           → ON DELETE SET NULL
--   5. public.impersonations.admin_id            → nullable + ON DELETE SET NULL
--   6. public.impersonations.target_user_id      → nullable + ON DELETE SET NULL
--   7. public.career_history.user_id             → ON DELETE CASCADE
--   (content_reviews submitter_id/reviewer_id have no FKs; left unchanged.)
--
-- Safety & idempotency guarantees:
--   - Inspects pg_catalog (pg_class, pg_namespace, pg_attribute, pg_constraint)
--     directly rather than relying on schema-ambiguous information_schema joins
--     or constraint names alone.
--   - Inspects ALL FK constraints on each column without returning early so stale
--     or duplicate blocking constraints are never left behind.
--   - Skips already-compliant, validated constraints without dropping them.
--   - Verifies source & target column existence, uuid types, and nullability.
--   - Fails loudly with an actionable error if orphaned rows exist (never
--     auto-deletes or rewrites user data).
--   - Runs inside an explicit BEGIN ... COMMIT transaction.
-- ─────────────────────────────────────────────────────────────────────────────

BEGIN;

CREATE OR REPLACE FUNCTION pg_temp.ensure_auth_users_fk(
  _schema text,
  _table text,
  _column text,
  _constraint_name text,
  _delete_action "char", -- 'n' = ON DELETE SET NULL, 'c' = ON DELETE CASCADE
  _drop_not_null boolean
) RETURNS void
LANGUAGE plpgsql
AS $$
DECLARE
  _table_oid oid;
  _users_oid oid;
  _col_attnum smallint;
  _col_type oid;
  _col_notnull boolean;
  _users_id_attnum smallint;
  _users_id_type oid;
  _existing record;
  _has_compliant boolean := false;
  _orphan_count bigint := 0;
  _delete_clause text;
BEGIN
  IF _delete_action = 'n'::"char" THEN
    _delete_clause := 'ON DELETE SET NULL';
  ELSIF _delete_action = 'c'::"char" THEN
    _delete_clause := 'ON DELETE CASCADE';
  ELSE
    RAISE EXCEPTION 'Unsupported delete action "%" for %.%.%', _delete_action, _schema, _table, _column;
  END IF;

  -- Resolve target table oid explicitly via pg_namespace + pg_class
  SELECT c.oid
    INTO _table_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = _schema
    AND c.relname = _table
    AND c.relkind IN ('r', 'p');

  IF _table_oid IS NULL THEN
    RAISE EXCEPTION 'Target table %.% does not exist', quote_ident(_schema), quote_ident(_table);
  END IF;

  -- Resolve referenced auth.users(id) oid and type explicitly
  SELECT c.oid, a.attnum, a.atttypid
    INTO _users_oid, _users_id_attnum, _users_id_type
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_attribute a ON a.attrelid = c.oid
  WHERE n.nspname = 'auth'
    AND c.relname = 'users'
    AND a.attname = 'id'
    AND NOT a.attisdropped;

  IF _users_oid IS NULL OR _users_id_attnum IS NULL THEN
    RAISE EXCEPTION 'Referenced relation auth.users(id) does not exist';
  END IF;

  -- Inspect source column metadata (existence, data type, nullability)
  SELECT a.attnum, a.atttypid, a.attnotnull
    INTO _col_attnum, _col_type, _col_notnull
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = _table_oid
    AND a.attname = _column
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF _col_attnum IS NULL THEN
    RAISE EXCEPTION 'Source column %.%.% does not exist',
      quote_ident(_schema), quote_ident(_table), quote_ident(_column);
  END IF;

  IF _col_type <> _users_id_type THEN
    RAISE EXCEPTION 'Type mismatch on %.%.%: expected %, found %',
      quote_ident(_schema), quote_ident(_table), quote_ident(_column),
      pg_catalog.format_type(_users_id_type, NULL),
      pg_catalog.format_type(_col_type, NULL);
  END IF;

  -- Drop NOT NULL before adding ON DELETE SET NULL when requested
  IF _drop_not_null AND _col_notnull THEN
    EXECUTE format('ALTER TABLE %I.%I ALTER COLUMN %I DROP NOT NULL', _schema, _table, _column);
    _col_notnull := false;
  END IF;

  -- Ensure ON DELETE SET NULL never targets a NOT NULL column
  IF _delete_action = 'n'::"char" AND _col_notnull THEN
    RAISE EXCEPTION 'Column %.%.% is NOT NULL and cannot use ON DELETE SET NULL without relaxing nullability',
      quote_ident(_schema), quote_ident(_table), quote_ident(_column);
  END IF;

  -- Inspect EVERY existing FK constraint on this column (no early return inside loop)
  FOR _existing IN
    SELECT c.oid,
           c.conname,
           c.confrelid,
           c.confkey,
           c.confdeltype,
           c.convalidated
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = _table_oid
      AND c.contype = 'f'
      AND c.conkey = ARRAY[_col_attnum]::smallint[]
    ORDER BY c.conname
  LOOP
    IF NOT _has_compliant
       AND _existing.confrelid = _users_oid
       AND _existing.confkey = ARRAY[_users_id_attnum]::smallint[]
       AND _existing.confdeltype = _delete_action
       AND _existing.convalidated THEN
      -- First fully compliant, validated FK on this column: preserve in-place
      _has_compliant := true;
    ELSE
      -- Drop mismatched, unvalidated, wrong-target, or redundant duplicate FK
      EXECUTE format('ALTER TABLE %I.%I DROP CONSTRAINT %I', _schema, _table, _existing.conname);
    END IF;
  END LOOP;

  -- All existing FKs checked; exit cleanly if a compliant constraint was retained
  IF _has_compliant THEN
    RETURN;
  END IF;

  -- Pre-flight orphan check with explicit diagnostic before ADD CONSTRAINT
  EXECUTE format(
    'SELECT COUNT(*) FROM %I.%I src WHERE src.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = src.%I)',
    _schema, _table, _column, _column
  ) INTO _orphan_count;

  IF _orphan_count > 0 THEN
    RAISE EXCEPTION
      'Cannot add foreign key % on %.%.%: detected % orphaned row(s) referencing missing auth.users(id). Inspect and remediate orphaned records with owner approval before retrying.',
      quote_ident(_constraint_name), quote_ident(_schema), quote_ident(_table), quote_ident(_column), _orphan_count;
  END IF;

  -- Guard against an unrelated FK on another column holding the exact target name
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    WHERE c.conrelid = _table_oid
      AND c.conname = _constraint_name
  ) THEN
    RAISE EXCEPTION
      'Constraint name % already exists on %.% with an unexpected column/type definition; resolve conflict manually.',
      quote_ident(_constraint_name), quote_ident(_schema), quote_ident(_table);
  END IF;

  EXECUTE format(
    'ALTER TABLE %I.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES auth.users(id) %s',
    _schema, _table, _constraint_name, _column, _delete_clause
  );
END $$;

-- 1. suspended_users.suspended_by → ON DELETE SET NULL (preserve suspension history)
SELECT pg_temp.ensure_auth_users_fk('public', 'suspended_users', 'suspended_by', 'suspended_users_suspended_by_fkey', 'n'::"char", false);

-- 2. site_settings.updated_by → ON DELETE SET NULL (preserve settings metadata)
SELECT pg_temp.ensure_auth_users_fk('public', 'site_settings', 'updated_by', 'site_settings_updated_by_fkey', 'n'::"char", false);

-- 3. analysis_configurations.created_by → ON DELETE SET NULL (preserve versioned engine configs)
SELECT pg_temp.ensure_auth_users_fk('public', 'analysis_configurations', 'created_by', 'analysis_configurations_created_by_fkey', 'n'::"char", false);

-- 4. analysis_results.user_id → ON DELETE SET NULL (delete-own-account removes user rows explicitly)
SELECT pg_temp.ensure_auth_users_fk('public', 'analysis_results', 'user_id', 'analysis_results_user_id_fkey', 'n'::"char", false);

-- 5 & 6. impersonations.admin_id / target_user_id → nullable + ON DELETE SET NULL
SELECT pg_temp.ensure_auth_users_fk('public', 'impersonations', 'admin_id', 'impersonations_admin_id_fkey', 'n'::"char", true);
SELECT pg_temp.ensure_auth_users_fk('public', 'impersonations', 'target_user_id', 'impersonations_target_user_id_fkey', 'n'::"char", true);

-- 7. career_history.user_id → ON DELETE CASCADE (personal quiz attempts)
SELECT pg_temp.ensure_auth_users_fk('public', 'career_history', 'user_id', 'career_history_user_id_fkey', 'c'::"char", false);

DROP FUNCTION IF EXISTS pg_temp.ensure_auth_users_fk(text, text, text, text, "char", boolean);

COMMIT;
