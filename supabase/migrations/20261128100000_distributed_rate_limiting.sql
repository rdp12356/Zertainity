-- ─────────────────────────────────────────────────────────────────────────────
-- Distributed Rate Limiting via PostgreSQL (Atomic + Bloat-Resistant)
--
-- Replaces in-memory Map-based rate limiters that do not survive isolate
-- cold starts and cannot coordinate across multiple Edge Function instances.
--
-- Atomicity & concurrency:
--   Uses transaction-scoped advisory lock `pg_advisory_xact_lock` keyed by
--   `hashtext(_resource || ':' || _key)` so concurrent calls for the same
--   resource+key serialize strictly inside PostgreSQL.
--
-- Bloat resistance:
--   Checks the sliding-window count BEFORE inserting. Denied requests (false)
--   are NOT inserted, preventing floods from bloating `rate_limit_log` or
--   indefinitely extending the caller's own lockout window.
--
-- Failure policy (enforced in `_shared/rate-limit.ts`):
--   - Sensitive/privileged resources FAIL CLOSED (503) if RPC fails.
--   - Public non-sensitive endpoints (e.g., support-chat) use an explicit
--     per-isolate emergency limiter fallback.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Rate limit log table (append-only for allowed events, auto-cleaned)
CREATE TABLE IF NOT EXISTS public.rate_limit_log (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key        text        NOT NULL,
  resource   text        NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Index for the sliding-window count query
CREATE INDEX IF NOT EXISTS idx_rate_limit_log_lookup
  ON public.rate_limit_log (resource, key, created_at DESC);

-- Index for cleanup purge by created_at
CREATE INDEX IF NOT EXISTS idx_rate_limit_log_created_at
  ON public.rate_limit_log (created_at);

-- Deny all client access; only service_role (Edge Functions) may call the RPC
ALTER TABLE public.rate_limit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limit_log FORCE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.rate_limit_log FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.rate_limit_log TO service_role;

-- 2. Atomic check-and-record function
--    Returns TRUE if the request is ALLOWED (and records it), FALSE if blocked.
CREATE OR REPLACE FUNCTION public.check_rate_limit(
  _key          text,
  _resource     text,
  _max_requests integer,
  _window_secs  integer
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  _cutoff timestamptz;
  _count  integer;
BEGIN
  IF _key IS NULL OR length(btrim(_key)) = 0
     OR _resource IS NULL OR length(btrim(_resource)) = 0
     OR _max_requests IS NULL OR _max_requests <= 0
     OR _window_secs IS NULL OR _window_secs <= 0 THEN
    RAISE EXCEPTION 'Invalid check_rate_limit arguments' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent checks for the same (resource, key) bucket
  PERFORM pg_advisory_xact_lock(hashtext(_resource || ':' || _key));

  _cutoff := now() - (_window_secs || ' seconds')::interval;

  SELECT count(*)::integer INTO _count
    FROM public.rate_limit_log
   WHERE resource = _resource
     AND key      = _key
     AND created_at >= _cutoff;

  IF _count >= _max_requests THEN
    RETURN false;
  END IF;

  INSERT INTO public.rate_limit_log (key, resource) VALUES (_key, _resource);
  RETURN true;
END;
$$;

-- Restrict execution: only service_role (Edge Functions) may call this
REVOKE ALL ON FUNCTION public.check_rate_limit(text, text, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, text, integer, integer)
  TO service_role;

-- 3. Cleanup function: purge rows older than max retention (default 1 hour)
--    Schedule via pg_cron or Supabase scheduled trigger.
CREATE OR REPLACE FUNCTION public.cleanup_rate_limit_log(
  _max_age_secs integer DEFAULT 3600
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  _deleted integer;
BEGIN
  IF _max_age_secs IS NULL OR _max_age_secs <= 0 THEN
    RAISE EXCEPTION 'Invalid cleanup retention seconds' USING ERRCODE = '22023';
  END IF;

  DELETE FROM public.rate_limit_log
   WHERE created_at < now() - (_max_age_secs || ' seconds')::interval;
  GET DIAGNOSTICS _deleted = ROW_COUNT;
  RETURN _deleted;
END;
$$;

REVOKE ALL ON FUNCTION public.cleanup_rate_limit_log(integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_rate_limit_log(integer)
  TO service_role;
