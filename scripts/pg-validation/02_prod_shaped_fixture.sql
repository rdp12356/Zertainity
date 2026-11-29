-- =============================================================================
-- scripts/pg-validation/02_prod_shaped_fixture.sql
--
-- Builds a self-contained disposable production-shaped schema fixture (zero
-- production credentials or data) matching Phase 19 read-only metadata for
-- `public.careers` and `public.user_saved_careers`, runs `20261129000000`
-- TWICE (testing idempotency), and proves byte-for-byte UUID & bookmark
-- preservation.
-- =============================================================================

\set ON_ERROR_STOP on

-- Dedicated isolated database so this fixture never collides with an
-- already-migrated `postgres` schema.
DROP DATABASE IF EXISTS phase22_prod_fixture WITH (FORCE);
CREATE DATABASE phase22_prod_fixture;
\connect phase22_prod_fixture

CREATE SCHEMA IF NOT EXISTS auth;
CREATE TABLE IF NOT EXISTS auth.users (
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

CREATE SCHEMA IF NOT EXISTS extensions;
CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
ALTER DATABASE phase22_prod_fixture SET search_path TO public, extensions;
SET search_path TO public, extensions;

-- 1. Production-shaped public.careers
CREATE TABLE public.careers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL,
  demand text NOT NULL CHECK (demand IN ('Very High', 'High', 'Medium', 'Low')),
  education text NOT NULL,
  created_at timestamptz DEFAULT now(),
  tagline text,
  overview text,
  salary_entry text,
  salary_mid text,
  salary_senior text,
  skills text[],
  entrance_exams text[],
  last_verified_at timestamptz DEFAULT now(),
  official_source_url text,
  CONSTRAINT careers_name_key UNIQUE (name)
);
ALTER TABLE public.careers ENABLE ROW LEVEL SECURITY;

-- 2. Production-shaped public.user_saved_careers
CREATE TABLE public.user_saved_careers (
  id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  career_slug text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  UNIQUE (user_id, career_slug)
);
ALTER TABLE public.user_saved_careers ENABLE ROW LEVEL SECURITY;

-- 3. Seed synthetic users, fixed-UUID careers & synthetic bookmarks
INSERT INTO auth.users (id, email) VALUES
  ('11111111-1111-4111-8111-111111111111', 'student-a@example.test'),
  ('22222222-2222-4222-8222-222222222222', 'student-b@example.test');

INSERT INTO public.careers (id, name, category, demand, education, official_source_url) VALUES
  ('aaaaaaaa-0000-4000-8000-000000000001', 'Software Development Engineer (SDE)', 'Technology', 'Very High', 'B.Tech/B.E. in CS/IT', 'https://ncs.gov.in'),
  ('aaaaaaaa-0000-4000-8000-000000000002', 'Medical Doctor (MBBS)', 'Healthcare', 'Very High', 'MBBS + NEET PG', 'https://nmc.org.in');

INSERT INTO public.user_saved_careers (id, user_id, career_slug) VALUES
  ('bbbbbbbb-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'software-engineer'),
  ('bbbbbbbb-0000-4000-8000-000000000002', '22222222-2222-4222-8222-222222222222', 'doctor-mbbs');

-- Snapshot pre-migration identities
CREATE TEMP TABLE _pre_careers AS SELECT id, name FROM public.careers ORDER BY id;
CREATE TEMP TABLE _pre_saved AS SELECT id, user_id, career_slug, created_at FROM public.user_saved_careers ORDER BY id;

-- 4. Execute Phase 20 migration TWICE (idempotency check)
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql
\i supabase/migrations/20261129000000_reconcile_careers_and_saved_careers_schema.sql

-- 5. Prove byte-for-byte preservation of UUIDs & bookmarks
DO $$
BEGIN
  ASSERT (SELECT COUNT(*) = 2 FROM public.careers), 'Career count changed';
  ASSERT NOT EXISTS (
    SELECT * FROM _pre_careers EXCEPT SELECT id, name FROM public.careers
  ) AND NOT EXISTS (
    SELECT id, name FROM public.careers EXCEPT SELECT * FROM _pre_careers
  ), 'Existing career UUIDs or names changed during migration!';

  ASSERT (SELECT COUNT(*) = 2 FROM public.user_saved_careers), 'Saved career count changed';
  ASSERT NOT EXISTS (
    SELECT * FROM _pre_saved EXCEPT SELECT id, user_id, career_slug, created_at FROM public.user_saved_careers
  ), 'Saved career rows or ownership changed during migration!';
END $$;
