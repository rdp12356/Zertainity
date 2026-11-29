-- =============================================================================
-- scripts/pg-validation/03_edge_cases_and_rls.sql
--
-- Self-contained, isolated PostgreSQL validation suite covering EVERY Phase 22
-- Section 6 edge case and real RLS isolation proof on a dedicated disposable
-- database (`phase22_edge_cases`) so it never collides with `postgres`.
--
-- Scenarios verified:
--   1. Legacy `career_id` UUIDs referencing `public.careers` -> mapped to
--      authoritative catalogue slugs (with 0 rows lost) + idempotent re-run +
--      real `SET LOCAL ROLE anon/authenticated` RLS isolation & least-privilege.
--   2. Legacy `career_id` containing unnormalized / whitespace / uppercase
--      slugs (pre-Phase-20 `useSavedCareers.ts` writes) -> normalized cleanly.
--   3. Legacy `car-*` ID in `public.careers` & `user_saved_careers` -> Part 1
--      maps deterministically while Part 2 fails loudly on non-UUID `careers.id`.
--   4. Unmappable / orphaned UUID in `user_saved_careers.career_id` -> fails
--      loudly BEFORE dropping `career_id` and rolls back safely.
--   5. Unmappable `car-*` ID (`public.careers` row with uncatalogued name) ->
--      fails loudly BEFORE dropping `career_id` and rolls back safely.
--   6. Conflicting non-empty `career_id` & `career_slug` -> fails loudly.
--   7. Post-normalization `(user_id, career_slug)` collision -> fails loudly
--      rather than silently deleting either bookmark.
--   8. Case-insensitive duplicate UUID PK on `public.careers` -> fails loudly.
-- =============================================================================

\set ON_ERROR_STOP on

DROP DATABASE IF EXISTS phase22_edge_cases WITH (FORCE);
CREATE DATABASE phase22_edge_cases;
\connect phase22_edge_cases

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
ALTER DATABASE phase22_edge_cases SET search_path TO public, extensions;
SET search_path TO public, extensions;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE auth.users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL
);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN CREATE ROLE service_role NOLOGIN; END IF;
END $$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('request.jwt.claims', true)::jsonb ->> 'sub', '')::uuid;
$$;

INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-4111-8111-111111111111', 'student-a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'student-b@example.test');

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 1: Legacy UUID `career_id` referencing `public.careers` + RLS + idempotency
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 1: Legacy UUID career_id conversion + idempotency + RLS ==='
CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  title text,
  slug text,
  category text NOT NULL,
  salary text,
  demand text,
  education text,
  official_source_url text,
  created_at timestamptz DEFAULT now()
);
ALTER TABLE public.careers ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);
ALTER TABLE public.user_saved_careers ENABLE ROW LEVEL SECURITY;

INSERT INTO public.careers (id, name, category, demand, education, official_source_url) VALUES
  ('77eb5085-6183-450b-8ed3-8bc6092775db', 'Software Development Engineer (SDE)', 'Technology', 'Very High', 'B.Tech CS/IT', 'https://ncs.gov.in'),
  ('120bb4b0-65f3-4c1f-9e29-54f5f24efce8', 'IAS Officer (Civil Services)', 'Government', 'Very High', 'Any Degree + UPSC', 'https://upsc.gov.in');

INSERT INTO public.user_saved_careers (id, user_id, career_id) VALUES
  ('bbbbbbbb-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', '77eb5085-6183-450b-8ed3-8bc6092775db'),
  ('bbbbbbbb-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', '120bb4b0-65f3-4c1f-9e29-54f5f24efce8');

\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql

DO $$
DECLARE
  _slug_a text;
  _slug_b text;
BEGIN
  SELECT career_slug INTO _slug_a FROM public.user_saved_careers WHERE id = 'bbbbbbbb-0000-4000-8000-000000000001';
  SELECT career_slug INTO _slug_b FROM public.user_saved_careers WHERE id = 'bbbbbbbb-0000-4000-8000-000000000002';
  ASSERT _slug_a = 'software-engineer', format('Expected software-engineer, got %s', _slug_a);
  ASSERT _slug_b = 'civil-services-ias-ips-ifs', format('Expected civil-services-ias-ips-ifs, got %s', _slug_b);
END $$;

-- Real RLS isolation proof on Case 1 converted schema
BEGIN;
SET LOCAL ROLE anon;
DO $$
DECLARE _cnt bigint;
BEGIN
  SELECT COUNT(*) INTO _cnt FROM public.careers;
  ASSERT _cnt = 2, format('anon expected 2 public.careers rows, got %s', _cnt);
  BEGIN
    SELECT COUNT(*) INTO _cnt FROM public.user_saved_careers;
    RAISE EXCEPTION 'Security test failed: anon allowed SELECT on user_saved_careers';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
RESET ROLE;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims', '{"sub":"11111111-1111-4111-8111-111111111111","role":"authenticated"}', true);
DO $$
DECLARE
  _visible bigint;
  _careers_cnt bigint;
  _del_count bigint;
  _ins_blocked boolean := false;
  _upd_blocked boolean := false;
BEGIN
  SELECT COUNT(*) INTO _careers_cnt FROM public.careers;
  ASSERT _careers_cnt = 2, format('authenticated expected 2 public.careers rows, got %s', _careers_cnt);

  SELECT COUNT(*) INTO _visible FROM public.user_saved_careers;
  ASSERT _visible = 1, format('User A saw %s rows instead of 1', _visible);

  BEGIN
    INSERT INTO public.user_saved_careers (user_id, career_slug)
    VALUES ('22222222-2222-4222-8222-222222222222', 'architect');
  EXCEPTION WHEN insufficient_privilege THEN
    _ins_blocked := true;
  END;
  ASSERT _ins_blocked, 'RLS failed to block User A inserting for User B';

  BEGIN
    UPDATE public.user_saved_careers SET career_slug = 'tampered';
  EXCEPTION WHEN insufficient_privilege THEN
    _upd_blocked := true;
  END;
  ASSERT _upd_blocked, 'UPDATE privilege on user_saved_careers should be revoked';

  DELETE FROM public.user_saved_careers WHERE user_id = '22222222-2222-4222-8222-222222222222';
  GET DIAGNOSTICS _del_count = ROW_COUNT;
  ASSERT _del_count = 0, format('User A deleted %s of User B rows', _del_count);

  INSERT INTO public.user_saved_careers (user_id, career_slug)
  VALUES ('11111111-1111-4111-8111-111111111111', 'data-scientist');
  DELETE FROM public.user_saved_careers
  WHERE user_id = '11111111-1111-4111-8111-111111111111' AND career_slug = 'data-scientist';
END $$;
ROLLBACK;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 2: Legacy `career_id` only with canonical & unnormalized slug strings
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 2: Legacy career_id slug normalization ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('d2ccc007-a60c-4856-a941-b6ba9e88eccd', 'Data Scientist', 'Technology', 'Very High', 'B.Tech');
INSERT INTO public.user_saved_careers (user_id, career_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '  Data-Scientist '),
  ('22222222-2222-4222-8222-222222222222', 'software-engineer');

\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql

DO $$
DECLARE _cnt bigint;
BEGIN
  SELECT COUNT(*) INTO _cnt
  FROM public.user_saved_careers
  WHERE career_slug IN ('data-scientist', 'software-engineer');
  ASSERT _cnt = 2, format('Expected 2 normalized slugs, found %s', _cnt);
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 3: Legacy `car-*` ID in public.careers & user_saved_careers (fails Part 2 cleanly)
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 3: Legacy car-* ID in public.careers rejected cleanly ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY,
  title text NOT NULL,
  category text NOT NULL,
  salary text,
  demand text,
  created_at timestamptz DEFAULT now()
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);

INSERT INTO public.careers (id, title, category, demand) VALUES
  ('car-1234', 'Data Scientist', 'Technology', 'Very High');
INSERT INTO public.user_saved_careers (user_id, career_id) VALUES
  ('11111111-1111-4111-8111-111111111111', 'car-1234');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
BEGIN
  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ), 'FAIL Case 3: migration should have rolled back and preserved career_id on car-* careers.id failure';
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 4: Unmappable / orphaned UUID in user_saved_careers.career_id -> fails loudly
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 4: Orphaned UUID career_id rejected before drop ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('d2ccc007-a60c-4856-a941-b6ba9e88eccd', 'Data Scientist', 'Technology', 'Very High', 'B.Tech');
INSERT INTO public.user_saved_careers (user_id, career_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '99999999-9999-4999-8999-999999999999');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
BEGIN
  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ), 'FAIL Case 4: orphaned UUID bookmark was NOT rejected';
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 5: Unmappable car-* referencing uncatalogued careers row -> fails loudly
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 5: Unmappable car-* bookmark rejected loudly ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL REFERENCES public.careers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('car-9999', 'Uncatalogued Experimental Role', 'Other', 'Medium', 'Any');
INSERT INTO public.user_saved_careers (user_id, career_id) VALUES
  ('11111111-1111-4111-8111-111111111111', 'car-9999');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
BEGIN
  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ), 'FAIL Case 5: unmappable car-* bookmark was NOT rejected';
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 6: Conflicting non-empty career_id and career_slug -> fails loudly
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 6: Conflicting dual columns rejected loudly ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text,
  career_slug text,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('77eb5085-6183-450b-8ed3-8bc6092775db', 'Software Development Engineer (SDE)', 'Technology', 'Very High', 'B.Tech');
INSERT INTO public.user_saved_careers (user_id, career_id, career_slug) VALUES
  ('11111111-1111-4111-8111-111111111111', '77eb5085-6183-450b-8ed3-8bc6092775db', 'data-scientist');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
BEGIN
  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ), 'FAIL Case 6: conflicting career_id / career_slug was NOT rejected';
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 7: Post-conversion (user_id, career_slug) collision -> fails loudly
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 7: Post-conversion duplicate collision rejected without silent delete ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_id)
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('77eb5085-6183-450b-8ed3-8bc6092775db', 'Software Development Engineer (SDE)', 'Technology', 'Very High', 'B.Tech');
INSERT INTO public.user_saved_careers (user_id, career_id) VALUES
  ('11111111-1111-4111-8111-111111111111', '77eb5085-6183-450b-8ed3-8bc6092775db'),
  ('11111111-1111-4111-8111-111111111111', 'software-engineer');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
DECLARE _row_cnt bigint;
BEGIN
  ASSERT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ), 'FAIL Case 7: duplicate collision was NOT rejected';

  SELECT COUNT(*) INTO _row_cnt FROM public.user_saved_careers;
  ASSERT _row_cnt = 2, format('FAIL Case 7: rows altered or dropped on collision failure (%s)', _row_cnt);
END $$;

-- ─────────────────────────────────────────────────────────────────────────────
-- CASE 8: Case-insensitive duplicate UUID PK on public.careers -> fails loudly
-- ─────────────────────────────────────────────────────────────────────────────
\echo '=== CASE 8: Case-insensitive duplicate careers.id UUID rejected loudly ==='
DROP SCHEMA public CASCADE;
CREATE SCHEMA public;

CREATE TABLE public.careers (
  id text PRIMARY KEY,
  name text,
  category text NOT NULL,
  demand text,
  education text
);
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_slug text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_slug)
);

INSERT INTO public.careers (id, name, category, demand, education) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'Architect', 'Engineering', 'High', 'B.Arch'),
  ('AAAAAAAA-0000-4000-8000-000000000001', 'Data Scientist', 'Technology', 'Very High', 'B.Tech');

\set ON_ERROR_STOP off
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\set ON_ERROR_STOP on

DO $$
DECLARE _id_type text;
BEGIN
  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod) INTO _id_type
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'careers' AND a.attname = 'id' AND NOT a.attisdropped;

  ASSERT _id_type = 'text', format('FAIL Case 8: expected careers.id text after rollback, got %s', _id_type);
END $$;

\echo '=== ALL PHASE 22 EDGE CASES & RLS CHECKS PASSED ==='
