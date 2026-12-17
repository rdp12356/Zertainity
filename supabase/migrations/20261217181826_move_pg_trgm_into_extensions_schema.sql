-- Remove pg_trgm extension functions from the public Data API schema.
-- Preserve the extension and its dependent indexes rather than dropping/recreating.
DO $migration$
DECLARE
  current_schema_name text;
  can_move boolean;
  dependent_indexes oid[];
BEGIN
  PERFORM set_config('lock_timeout', '3s', true);
  SELECT n.nspname, e.extrelocatable INTO current_schema_name, can_move
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
  WHERE e.extname = 'pg_trgm';
  IF current_schema_name = 'extensions' THEN RETURN; END IF;
  IF current_schema_name IS DISTINCT FROM 'public' OR NOT coalesce(can_move, false) THEN
    RAISE EXCEPTION 'unexpected pg_trgm configuration';
  END IF;
  SELECT coalesce(array_agg(DISTINCT i.indexrelid), ARRAY[]::oid[]) INTO dependent_indexes
  FROM pg_index i JOIN pg_opclass oc ON oc.oid = ANY(i.indclass::oid[])
  JOIN pg_namespace n ON n.oid = oc.opcnamespace
  WHERE n.nspname = 'public' AND oc.opcname IN ('gin_trgm_ops', 'gist_trgm_ops')
    AND i.indisvalid;
  ALTER EXTENSION pg_trgm SET SCHEMA extensions;
  IF EXISTS (SELECT 1 FROM unnest(dependent_indexes) AS preserved(oid)
      LEFT JOIN pg_index i ON i.indexrelid = preserved.oid
      WHERE i.indexrelid IS NULL OR NOT i.indisvalid) THEN
    RAISE EXCEPTION 'pg_trgm index preservation check failed';
  END IF;
  IF extensions.similarity('career','career') <> 1 THEN
    RAISE EXCEPTION 'pg_trgm functional check failed';
  END IF;
END $migration$;
