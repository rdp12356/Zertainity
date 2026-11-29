-- =============================================================================
-- Reconcile Clean-Install `public.careers` & `public.user_saved_careers` Schemas
-- with Canonical Production UUID + Slug Bookmark Contracts
--
-- Target Parity:
--   1. `public.user_saved_careers`:
--        - Canonical column: `career_slug text NOT NULL`
--        - Constraint: `UNIQUE (user_id, career_slug)`
--        - Resolves any legacy `career_id` referencing `public.careers(id)`
--          (UUID or `car-*` legacy Admin IDs) or verified legacy career titles
--          to canonical application slugs via an authoritative catalogue lookup
--          matching `CAREER_ROLE_DETAILS`, `CAREER_SLUG_BY_LIST_NAME`, and the
--          `20260425161801` seeded production catalogue BEFORE dropping `career_id`.
--        - Fails loudly (`RAISE EXCEPTION`) on any unmappable UUID, unmappable
--          `car-*` ID, orphaned `careers.id`, conflicting dual columns, NULL/blank
--          values, or post-normalization `(user_id, career_slug)` collision
--          rather than silently dropping or guessing bookmarks.
--        - Removes legacy `career_id REFERENCES public.careers(id)` FK (present
--          on clean-install via 20260731080033, absent on production) so student
--          bookmarks store stable static catalogue slugs safely and do not block
--          `public.careers.id` UUID alignment.
--        - Preserves user ownership FK to `auth.users(id)` and own-user RLS.
--   2. `public.careers`:
--        - Canonical PK: `id uuid NOT NULL DEFAULT gen_random_uuid()`
--        - Validates zero NULL/duplicate/non-UUID IDs before `::uuid` conversion
--          (fails loudly rather than rewriting incompatible IDs).
--        - Aligns `name` (NOT NULL + UNIQUE `careers_name_key`), `demand`
--          (NOT NULL + CHECK `careers_demand_check`), `education` (NOT NULL),
--          `last_verified_at timestamptz DEFAULT now()`, and drops unused local
--          legacy columns (`title`, `slug`, `salary`) after preserving any values.
--
-- Safety & Idempotency:
--   - Inspects `pg_catalog` directly before mutating any column or constraint.
--   - Runs as a safe no-op on already-compliant production databases.
--   - Does NOT modify production data or suppress errors via broad CATCH blocks.
-- =============================================================================

BEGIN;

-- ─── PART 1: Reconcile `public.user_saved_careers` FIRST (removes careers FK) ─

DO $$
DECLARE
  _usc_oid oid;
  _careers_oid oid;
  _fk record;
  _uq record;
  _has_career_id boolean;
  _has_career_slug boolean;
  _c_has_name boolean := false;
  _c_has_title boolean := false;
  _c_has_slug boolean := false;
  _id_expr text := 'NULL::text';
  _c_slug_expr text := 'NULL::text';
  _c_name_expr text := 'NULL::text';
  _c_title_expr text := 'NULL::text';
  _conflict_count bigint;
  _err_count bigint;
  _err_sample text;
  _null_slugs bigint;
  _dup_rows bigint;
BEGIN
  SELECT c.oid INTO _usc_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND c.relkind IN ('r', 'p');

  IF _usc_oid IS NULL THEN
    RAISE EXCEPTION 'Required table public.user_saved_careers does not exist';
  END IF;

  SELECT c.oid INTO _careers_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'careers' AND c.relkind IN ('r', 'p');

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _usc_oid AND attname = 'career_id' AND attnum > 0 AND NOT attisdropped
  ) INTO _has_career_id;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _usc_oid AND attname = 'career_slug' AND attnum > 0 AND NOT attisdropped
  ) INTO _has_career_slug;

  IF NOT _has_career_id AND NOT _has_career_slug THEN
    RAISE EXCEPTION 'public.user_saved_careers has neither career_id nor career_slug';
  END IF;

  -- Authoritative canonical slug allow-list and verified title/alias mapping
  -- Derived strictly from CAREER_ROLE_DETAILS, CAREER_SLUG_BY_LIST_NAME, and 20260425161801 seed rows.
  CREATE TEMP TABLE IF NOT EXISTS pg_temp._p22_canonical_slugs (
    slug text PRIMARY KEY
  ) ON COMMIT DROP;
  TRUNCATE TABLE pg_temp._p22_canonical_slugs;
  INSERT INTO pg_temp._p22_canonical_slugs (slug) VALUES
    ('3d-animator-vfx-artist'),
    ('actuary'),
    ('aeronautical-engineer'),
    ('agricultural-scientist'),
    ('ai-ml-engineer'),
    ('architect'),
    ('automobile-engineer'),
    ('ayurvedic-doctor-bams'),
    ('b2b-sales-manager'),
    ('bank-po-probationary-officer'),
    ('biotechnologist'),
    ('block-development-officer-bdo'),
    ('blockchain-developer'),
    ('business-analyst'),
    ('chartered-accountant-ca'),
    ('chemical-engineer'),
    ('civil-engineer'),
    ('civil-services-ias-ips-ifs'),
    ('cloud-architect'),
    ('college-professor'),
    ('commercial-pilot'),
    ('company-secretary-cs'),
    ('content-strategist'),
    ('corporate-lawyer'),
    ('cost-accountant-cma'),
    ('criminal-lawyer'),
    ('cyber-lawyer'),
    ('cybersecurity-analyst'),
    ('data-engineer'),
    ('data-scientist'),
    ('database-administrator'),
    ('defense-officer-army-navy-air'),
    ('dentist'),
    ('devops-engineer'),
    ('digital-copywriter'),
    ('digital-marketing-manager'),
    ('diplomat-ifs'),
    ('doctor-mbbs'),
    ('e-commerce-manager'),
    ('educational-counselor'),
    ('electrical-engineer'),
    ('electronics-engineer'),
    ('environmental-engineer'),
    ('fashion-designer'),
    ('film-video-editor'),
    ('financial-analyst'),
    ('food-technologist'),
    ('forensic-auditor'),
    ('full-stack-developer'),
    ('game-developer'),
    ('graphic-designer'),
    ('healthcare-administrator'),
    ('homeopathic-doctor-bhms'),
    ('hotel-general-manager'),
    ('indian-forest-service-ifs'),
    ('indian-revenue-service-irs'),
    ('industrial-engineer'),
    ('interior-designer'),
    ('investment-banker'),
    ('journalist-reporter'),
    ('judge-magistrate'),
    ('legal-advisor'),
    ('litigation-lawyer'),
    ('management-consultant'),
    ('marine-engineer'),
    ('mechanical-engineer'),
    ('medical-lab-technician'),
    ('merchant-navy-deck-officer'),
    ('mining-engineer'),
    ('mobile-app-developer'),
    ('network-administrator'),
    ('nurse'),
    ('nutritionist-dietitian'),
    ('operations-manager'),
    ('optometrist'),
    ('patent-attorney'),
    ('petroleum-engineer'),
    ('pharmacist'),
    ('physiotherapist'),
    ('police-sub-inspector'),
    ('pr-corporate-comm-manager'),
    ('product-designer'),
    ('product-manager'),
    ('psychologist-therapist'),
    ('public-prosecutor'),
    ('radiologist'),
    ('railway-services-officer'),
    ('rbi-grade-b-officer'),
    ('research-scientist'),
    ('risk-manager'),
    ('robotics-engineer'),
    ('school-teacher'),
    ('screenwriter'),
    ('site-reliability-eng-sre'),
    ('software-engineer'),
    ('sound-engineer'),
    ('special-educator'),
    ('speech-therapist'),
    ('ssc-cgl-officer'),
    ('state-psc-officer'),
    ('stock-broker'),
    ('supply-chain-manager'),
    ('tax-consultant'),
    ('tax-lawyer'),
    ('textile-engineer'),
    ('ui-ux-designer'),
    ('veterinarian'),
    ('wealth-manager');

  CREATE TEMP TABLE IF NOT EXISTS pg_temp._p22_name_to_slug (
    name_lower text PRIMARY KEY,
    canonical_slug text NOT NULL
  ) ON COMMIT DROP;
  TRUNCATE TABLE pg_temp._p22_name_to_slug;
  INSERT INTO pg_temp._p22_name_to_slug (name_lower, canonical_slug) VALUES
    ('3d animator / vfx artist', '3d-animator-vfx-artist'),
    ('actuary', 'actuary'),
    ('aeronautical engineer', 'aeronautical-engineer'),
    ('agricultural officer', 'agricultural-scientist'),
    ('agricultural scientist', 'agricultural-scientist'),
    ('ai/ml engineer', 'ai-ml-engineer'),
    ('architect', 'architect'),
    ('automobile engineer', 'automobile-engineer'),
    ('ayurvedic doctor (bams)', 'ayurvedic-doctor-bams'),
    ('b2b sales manager', 'b2b-sales-manager'),
    ('bank po (probationary officer)', 'bank-po-probationary-officer'),
    ('bank po / clercial officer', 'bank-po-probationary-officer'),
    ('bank po / clerical officer', 'bank-po-probationary-officer'),
    ('biotechnologist', 'biotechnologist'),
    ('block development officer (bdo)', 'block-development-officer-bdo'),
    ('blockchain developer', 'blockchain-developer'),
    ('business analyst', 'business-analyst'),
    ('chartered accountant (ca)', 'chartered-accountant-ca'),
    ('chemical engineer', 'chemical-engineer'),
    ('civil engineer', 'civil-engineer'),
    ('civil services (ias/ips/ifs)', 'civil-services-ias-ips-ifs'),
    ('cloud architect', 'cloud-architect'),
    ('college professor', 'college-professor'),
    ('commercial pilot', 'commercial-pilot'),
    ('company secretary (cs)', 'company-secretary-cs'),
    ('content strategist', 'content-strategist'),
    ('corporate lawyer', 'corporate-lawyer'),
    ('cost accountant (cma)', 'cost-accountant-cma'),
    ('criminal lawyer', 'criminal-lawyer'),
    ('cyber law expert', 'cyber-lawyer'),
    ('cyber lawyer', 'cyber-lawyer'),
    ('cybersecurity analyst', 'cybersecurity-analyst'),
    ('data engineer', 'data-engineer'),
    ('data scientist', 'data-scientist'),
    ('database administrator', 'database-administrator'),
    ('defense officer (army/navy/air)', 'defense-officer-army-navy-air'),
    ('defense services (army/navy/af)', 'defense-officer-army-navy-air'),
    ('dentist', 'dentist'),
    ('devops engineer', 'devops-engineer'),
    ('digital content writer / copywriter', 'digital-copywriter'),
    ('digital marketing manager', 'digital-marketing-manager'),
    ('digital marketing specialist', 'digital-marketing-manager'),
    ('diplomat (ifs)', 'diplomat-ifs'),
    ('doctor (mbbs)', 'doctor-mbbs'),
    ('e-commerce manager', 'e-commerce-manager'),
    ('education counselor', 'educational-counselor'),
    ('educational counselor', 'educational-counselor'),
    ('electrical engineer', 'electrical-engineer'),
    ('electronics engineer', 'electronics-engineer'),
    ('environmental engineer', 'environmental-engineer'),
    ('fashion designer', 'fashion-designer'),
    ('film / video editor', 'film-video-editor'),
    ('film/video editor', 'film-video-editor'),
    ('financial analyst', 'financial-analyst'),
    ('food technologist', 'food-technologist'),
    ('forensic auditor', 'forensic-auditor'),
    ('full stack developer', 'full-stack-developer'),
    ('full stack web developer', 'full-stack-developer'),
    ('game developer', 'game-developer'),
    ('graphic designer', 'graphic-designer'),
    ('healthcare administrator', 'healthcare-administrator'),
    ('homeopathic doctor (bhms)', 'homeopathic-doctor-bhms'),
    ('hotel general manager', 'hotel-general-manager'),
    ('hotel manager', 'hotel-general-manager'),
    ('ias officer (civil services)', 'civil-services-ias-ips-ifs'),
    ('indian forest service (ifs)', 'indian-forest-service-ifs'),
    ('indian revenue service (irs)', 'indian-revenue-service-irs'),
    ('indian revenue service (irs) officer', 'indian-revenue-service-irs'),
    ('industrial engineer', 'industrial-engineer'),
    ('interior designer', 'interior-designer'),
    ('investment banker', 'investment-banker'),
    ('journalist / reporter', 'journalist-reporter'),
    ('judge / magistrate', 'judge-magistrate'),
    ('legal advisor', 'legal-advisor'),
    ('litigation lawyer', 'litigation-lawyer'),
    ('management consultant', 'management-consultant'),
    ('marine engineer', 'marine-engineer'),
    ('mechanical engineer', 'mechanical-engineer'),
    ('medical doctor (mbbs)', 'doctor-mbbs'),
    ('medical lab technician', 'medical-lab-technician'),
    ('merchant navy officer (deck / engine)', 'merchant-navy-deck-officer'),
    ('merchant navy officer (deck/engine)', 'merchant-navy-deck-officer'),
    ('mining engineer', 'mining-engineer'),
    ('mobile app developer', 'mobile-app-developer'),
    ('network administrator', 'network-administrator'),
    ('nurse', 'nurse'),
    ('nutritionist / dietitian', 'nutritionist-dietitian'),
    ('operations manager', 'operations-manager'),
    ('optometrist', 'optometrist'),
    ('patent attorney', 'patent-attorney'),
    ('petroleum engineer', 'petroleum-engineer'),
    ('pharmacist', 'pharmacist'),
    ('physiotherapist', 'physiotherapist'),
    ('police sub-inspector', 'police-sub-inspector'),
    ('product designer', 'product-designer'),
    ('product manager', 'product-manager'),
    ('psychologist / therapist', 'psychologist-therapist'),
    ('public prosecutor', 'public-prosecutor'),
    ('public relations (pr) manager', 'pr-corporate-comm-manager'),
    ('radiologist', 'radiologist'),
    ('railway services (rrb / irms) officer', 'railway-services-officer'),
    ('railway services (rrb)', 'railway-services-officer'),
    ('rbi grade b officer', 'rbi-grade-b-officer'),
    ('research scientist', 'research-scientist'),
    ('research scientist (drdo/isro/csir)', 'research-scientist'),
    ('risk manager', 'risk-manager'),
    ('robotics engineer', 'robotics-engineer'),
    ('school teacher', 'school-teacher'),
    ('school teacher (pgt/tgt)', 'school-teacher'),
    ('screenwriter / script developer', 'screenwriter'),
    ('site reliability eng (sre)', 'site-reliability-eng-sre'),
    ('software development engineer (sde)', 'software-engineer'),
    ('software engineer', 'software-engineer'),
    ('sound engineer', 'sound-engineer'),
    ('special educator', 'special-educator'),
    ('speech therapist', 'speech-therapist'),
    ('ssc cgl officer', 'ssc-cgl-officer'),
    ('staff selection commission (ssc)', 'ssc-cgl-officer'),
    ('state civil services (pcs)', 'state-psc-officer'),
    ('state psc officer', 'state-psc-officer'),
    ('stock broker', 'stock-broker'),
    ('supply chain manager', 'supply-chain-manager'),
    ('tax consultant', 'tax-consultant'),
    ('tax lawyer', 'tax-lawyer'),
    ('textile engineer', 'textile-engineer'),
    ('ui/ux designer', 'ui-ux-designer'),
    ('university professor / lecturer', 'college-professor'),
    ('veterinarian', 'veterinarian'),
    ('wealth manager', 'wealth-manager');

  -- Map existing public.careers rows (by id::text) to authoritative canonical slugs BEFORE any alteration
  CREATE TEMP TABLE IF NOT EXISTS pg_temp._p22_career_id_map (
    career_id_lower text PRIMARY KEY,
    resolved_slug text
  ) ON COMMIT DROP;
  TRUNCATE TABLE pg_temp._p22_career_id_map;

  IF _careers_oid IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = _careers_oid AND attname = 'name' AND attnum > 0 AND NOT attisdropped
    ) INTO _c_has_name;
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = _careers_oid AND attname = 'title' AND attnum > 0 AND NOT attisdropped
    ) INTO _c_has_title;
    SELECT EXISTS (
      SELECT 1 FROM pg_catalog.pg_attribute
      WHERE attrelid = _careers_oid AND attname = 'slug' AND attnum > 0 AND NOT attisdropped
    ) INTO _c_has_slug;

    IF _c_has_slug THEN _c_slug_expr := 'NULLIF(lower(btrim(c.slug::text)), '''')'; END IF;
    IF _c_has_name THEN _c_name_expr := 'NULLIF(lower(btrim(c.name::text)), '''')'; END IF;
    IF _c_has_title THEN _c_title_expr := 'NULLIF(lower(btrim(c.title::text)), '''')'; END IF;

    EXECUTE format($sql$
      INSERT INTO pg_temp._p22_career_id_map (career_id_lower, resolved_slug)
      SELECT DISTINCT ON (lower(btrim(c.id::text)))
        lower(btrim(c.id::text)) AS career_id_lower,
        COALESCE(
          cs.slug,
          ns.canonical_slug,
          nn.canonical_slug,
          nt.canonical_slug
        ) AS resolved_slug
      FROM public.careers c
      LEFT JOIN pg_temp._p22_canonical_slugs cs ON cs.slug = %s
      LEFT JOIN pg_temp._p22_name_to_slug ns ON ns.name_lower = %s
      LEFT JOIN pg_temp._p22_name_to_slug nn ON nn.name_lower = %s
      LEFT JOIN pg_temp._p22_name_to_slug nt ON nt.name_lower = %s
      WHERE c.id IS NOT NULL AND btrim(c.id::text) <> ''
      ORDER BY lower(btrim(c.id::text))
    $sql$, _c_slug_expr, _c_slug_expr, _c_name_expr, _c_title_expr);
  END IF;

  -- Build deterministic row-by-row resolution BEFORE dropping FK or renaming/dropping career_id
  CREATE TEMP TABLE IF NOT EXISTS pg_temp._p22_usc_resolution (
    row_ctid tid PRIMARY KEY,
    user_id uuid NOT NULL,
    raw_id text,
    raw_slug text,
    resolved_id text,
    resolved_slug text,
    final_slug text,
    err_reason text
  ) ON COMMIT DROP;
  TRUNCATE TABLE pg_temp._p22_usc_resolution;

  _id_expr := CASE WHEN _has_career_id THEN 'NULLIF(btrim(u.career_id::text), '''')' ELSE 'NULL::text' END;

  EXECUTE format($sql$
    INSERT INTO pg_temp._p22_usc_resolution (
      row_ctid, user_id, raw_id, raw_slug, resolved_id, resolved_slug, final_slug, err_reason
    )
    WITH src AS (
      SELECT
        u.ctid AS row_ctid,
        u.user_id,
        %s AS raw_id,
        %s AS raw_slug
      FROM public.user_saved_careers u
    ),
    res AS (
      SELECT
        s.row_ctid,
        s.user_id,
        s.raw_id,
        s.raw_slug,
        CASE
          WHEN s.raw_id IS NULL THEN NULL
          WHEN cid_map.career_id_lower IS NOT NULL THEN cid_map.resolved_slug
          WHEN lower(s.raw_id) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN NULL
          WHEN lower(s.raw_id) ~ '^car-' THEN NULL
          WHEN cs_id.slug IS NOT NULL THEN cs_id.slug
          WHEN ns_id.canonical_slug IS NOT NULL THEN ns_id.canonical_slug
          WHEN lower(s.raw_id) ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN lower(s.raw_id)
          ELSE NULL
        END AS resolved_id,
        CASE
          WHEN s.raw_id IS NULL THEN NULL
          WHEN cid_map.career_id_lower IS NOT NULL AND cid_map.resolved_slug IS NULL THEN 'career_id references unmappable public.careers row'
          WHEN cid_map.career_id_lower IS NULL AND lower(s.raw_id) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN 'orphaned or unmappable UUID career_id'
          WHEN cid_map.career_id_lower IS NULL AND lower(s.raw_id) ~ '^car-' THEN 'orphaned or unmappable car-* legacy career_id'
          WHEN cid_map.career_id_lower IS NULL AND cs_id.slug IS NULL AND ns_id.canonical_slug IS NULL AND lower(s.raw_id) !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN 'unmappable non-slug career_id'
          ELSE NULL
        END AS id_err,
        CASE
          WHEN s.raw_slug IS NULL THEN NULL
          WHEN cslug_map.career_id_lower IS NOT NULL THEN cslug_map.resolved_slug
          WHEN lower(s.raw_slug) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN NULL
          WHEN lower(s.raw_slug) ~ '^car-' THEN NULL
          WHEN cs_slug.slug IS NOT NULL THEN cs_slug.slug
          WHEN ns_slug.canonical_slug IS NOT NULL THEN ns_slug.canonical_slug
          WHEN lower(s.raw_slug) ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN lower(s.raw_slug)
          ELSE NULL
        END AS resolved_slug,
        CASE
          WHEN s.raw_slug IS NULL THEN NULL
          WHEN cslug_map.career_id_lower IS NOT NULL AND cslug_map.resolved_slug IS NULL THEN 'career_slug references unmappable public.careers row'
          WHEN cslug_map.career_id_lower IS NULL AND lower(s.raw_slug) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN 'orphaned or unmappable UUID career_slug'
          WHEN cslug_map.career_id_lower IS NULL AND lower(s.raw_slug) ~ '^car-' THEN 'orphaned or unmappable car-* career_slug'
          WHEN cslug_map.career_id_lower IS NULL AND cs_slug.slug IS NULL AND ns_slug.canonical_slug IS NULL AND lower(s.raw_slug) !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' THEN 'unmappable non-slug career_slug'
          ELSE NULL
        END AS slug_err
      FROM src s
      LEFT JOIN pg_temp._p22_career_id_map cid_map ON cid_map.career_id_lower = lower(s.raw_id)
      LEFT JOIN pg_temp._p22_canonical_slugs cs_id ON cs_id.slug = lower(s.raw_id)
      LEFT JOIN pg_temp._p22_name_to_slug ns_id ON ns_id.name_lower = lower(s.raw_id)
      LEFT JOIN pg_temp._p22_career_id_map cslug_map ON cslug_map.career_id_lower = lower(s.raw_slug)
      LEFT JOIN pg_temp._p22_canonical_slugs cs_slug ON cs_slug.slug = lower(s.raw_slug)
      LEFT JOIN pg_temp._p22_name_to_slug ns_slug ON ns_slug.name_lower = lower(s.raw_slug)
    )
    SELECT
      r.row_ctid,
      r.user_id,
      r.raw_id,
      r.raw_slug,
      r.resolved_id,
      r.resolved_slug,
      COALESCE(r.resolved_slug, r.resolved_id) AS final_slug,
      CASE
        WHEN r.raw_id IS NULL AND r.raw_slug IS NULL THEN 'NULL or blank career identifier'
        WHEN r.id_err IS NOT NULL THEN r.id_err
        WHEN r.slug_err IS NOT NULL THEN r.slug_err
        WHEN r.resolved_id IS NOT NULL AND r.resolved_slug IS NOT NULL AND r.resolved_id <> r.resolved_slug THEN 'conflicting non-empty career_id and career_slug values'
        WHEN COALESCE(r.resolved_slug, r.resolved_id) IS NULL THEN 'could not resolve canonical career_slug'
        ELSE NULL
      END AS err_reason
    FROM res r
  $sql$,
    _id_expr,
    CASE WHEN _has_career_slug THEN 'NULLIF(btrim(u.career_slug::text), '''')' ELSE 'NULL::text' END
  );

  SELECT COUNT(*) FILTER (WHERE err_reason = 'conflicting non-empty career_id and career_slug values'),
         COUNT(*) FILTER (WHERE err_reason IS NOT NULL),
         MIN(err_reason || ' (raw_id=' || COALESCE(raw_id, '<null>') || ', raw_slug=' || COALESCE(raw_slug, '<null>') || ')')
           FILTER (WHERE err_reason IS NOT NULL)
  INTO _conflict_count, _err_count, _err_sample
  FROM pg_temp._p22_usc_resolution;

  IF _conflict_count > 0 THEN
    RAISE EXCEPTION 'Cannot reconcile public.user_saved_careers: % row(s) have conflicting non-empty career_id and career_slug values (sample: %)', _conflict_count, _err_sample;
  END IF;

  IF _err_count > 0 THEN
    RAISE EXCEPTION 'Cannot reconcile public.user_saved_careers: % row(s) failed legacy bookmark resolution (sample: %)', _err_count, _err_sample;
  END IF;

  SELECT COUNT(*) INTO _null_slugs
  FROM pg_temp._p22_usc_resolution
  WHERE final_slug IS NULL OR btrim(final_slug) = '';
  IF _null_slugs > 0 THEN
    RAISE EXCEPTION 'Cannot normalize public.user_saved_careers: found % row(s) with NULL or blank resolved career_slug', _null_slugs;
  END IF;

  SELECT COUNT(*) INTO _dup_rows
  FROM (
    SELECT user_id, final_slug
    FROM pg_temp._p22_usc_resolution
    GROUP BY user_id, final_slug
    HAVING COUNT(*) > 1
  ) d;
  IF _dup_rows > 0 THEN
    RAISE EXCEPTION 'Cannot enforce UNIQUE(user_id, career_slug): legacy conversion or normalization caused % duplicate (user_id, career_slug) group(s). Remediate duplicates explicitly before running.', _dup_rows;
  END IF;

  -- Drop any FK constraint on user_saved_careers referencing public.careers ONLY after resolution checks pass
  IF _careers_oid IS NOT NULL THEN
    FOR _fk IN
      SELECT conname
      FROM pg_catalog.pg_constraint
      WHERE conrelid = _usc_oid AND contype = 'f' AND confrelid = _careers_oid
      ORDER BY conname
    LOOP
      EXECUTE format('ALTER TABLE public.user_saved_careers DROP CONSTRAINT %I', _fk.conname);
    END LOOP;
  END IF;

  -- Drop legacy unique constraints/indexes on career_id or career_slug so multi-row updates never collide mid-statement
  ALTER TABLE public.user_saved_careers DROP CONSTRAINT IF EXISTS user_saved_careers_user_id_career_id_key;
  ALTER TABLE public.user_saved_careers DROP CONSTRAINT IF EXISTS user_saved_careers_user_id_career_slug_key;
  FOR _uq IN
    SELECT c.conname
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_attribute a1 ON a1.attrelid = c.conrelid AND a1.attname = 'user_id'
    JOIN pg_catalog.pg_attribute a2 ON a2.attrelid = c.conrelid AND a2.attname IN ('career_id', 'career_slug')
    WHERE c.conrelid = _usc_oid
      AND c.contype = 'u'
      AND (c.conkey = ARRAY[a1.attnum, a2.attnum]::smallint[] OR c.conkey = ARRAY[a2.attnum, a1.attnum]::smallint[])
    ORDER BY c.conname
  LOOP
    EXECUTE format('ALTER TABLE public.user_saved_careers DROP CONSTRAINT %I', _uq.conname);
  END LOOP;
  FOR _uq IN
    SELECT idx.relname AS idxname
    FROM pg_catalog.pg_index i
    JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
    JOIN pg_catalog.pg_attribute a1 ON a1.attrelid = i.indrelid AND a1.attname = 'user_id'
    JOIN pg_catalog.pg_attribute a2 ON a2.attrelid = i.indrelid AND a2.attname IN ('career_id', 'career_slug')
    WHERE i.indrelid = _usc_oid
      AND i.indisunique
      AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_constraint c WHERE c.conindid = i.indexrelid)
      AND (i.indkey::smallint[] = ARRAY[a1.attnum, a2.attnum]::smallint[] OR i.indkey::smallint[] = ARRAY[a2.attnum, a1.attnum]::smallint[])
    ORDER BY idx.relname
  LOOP
    EXECUTE format('DROP INDEX IF EXISTS public.%I', _uq.idxname);
  END LOOP;

  IF _has_career_id AND NOT _has_career_slug THEN
    EXECUTE $sql$
      UPDATE public.user_saved_careers u
      SET career_id = r.final_slug
      FROM pg_temp._p22_usc_resolution r
      WHERE u.ctid = r.row_ctid
        AND u.career_id IS DISTINCT FROM r.final_slug
    $sql$;
    ALTER TABLE public.user_saved_careers RENAME COLUMN career_id TO career_slug;
  ELSIF _has_career_id AND _has_career_slug THEN
    EXECUTE $sql$
      UPDATE public.user_saved_careers u
      SET career_slug = r.final_slug
      FROM pg_temp._p22_usc_resolution r
      WHERE u.ctid = r.row_ctid
        AND u.career_slug IS DISTINCT FROM r.final_slug
    $sql$;
    ALTER TABLE public.user_saved_careers DROP COLUMN career_id;
  ELSE
    EXECUTE $sql$
      UPDATE public.user_saved_careers u
      SET career_slug = r.final_slug
      FROM pg_temp._p22_usc_resolution r
      WHERE u.ctid = r.row_ctid
        AND u.career_slug IS DISTINCT FROM r.final_slug
    $sql$;
  END IF;

  -- Verify post-update invariants
  EXECUTE $sql$
    SELECT COUNT(*)
    FROM public.user_saved_careers
    WHERE career_slug IS NULL OR btrim(career_slug) = ''
  $sql$ INTO _null_slugs;
  IF _null_slugs > 0 THEN
    RAISE EXCEPTION 'Cannot normalize public.user_saved_careers: found % row(s) with NULL or blank career_slug', _null_slugs;
  END IF;

  EXECUTE $sql$
    SELECT COUNT(*)
    FROM (
      SELECT user_id, career_slug
      FROM public.user_saved_careers
      GROUP BY user_id, career_slug
      HAVING COUNT(*) > 1
    ) d
  $sql$ INTO _dup_rows;
  IF _dup_rows > 0 THEN
    RAISE EXCEPTION 'Cannot enforce UNIQUE(user_id, career_slug): found % duplicate group(s)', _dup_rows;
  END IF;

  ALTER TABLE public.user_saved_careers ALTER COLUMN career_slug SET NOT NULL;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_attribute a1 ON a1.attrelid = c.conrelid AND a1.attname = 'user_id'
    JOIN pg_catalog.pg_attribute a2 ON a2.attrelid = c.conrelid AND a2.attname = 'career_slug'
    WHERE c.conrelid = _usc_oid
      AND c.contype = 'u'
      AND c.conkey = ARRAY[a1.attnum, a2.attnum]::smallint[]
  ) THEN
    ALTER TABLE public.user_saved_careers
      ADD CONSTRAINT user_saved_careers_user_id_career_slug_key UNIQUE (user_id, career_slug);
  END IF;
END $$;

-- Preserve/strengthen user_saved_careers RLS & least-privilege grants
ALTER TABLE public.user_saved_careers ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users with edit_careers permission can view all saved careers" ON public.user_saved_careers;
DROP POLICY IF EXISTS "Users with edit_careers permission can delete all saved careers" ON public.user_saved_careers;
DROP POLICY IF EXISTS "Users can view their own saved careers" ON public.user_saved_careers;
DROP POLICY IF EXISTS "Users can insert their own saved careers" ON public.user_saved_careers;
DROP POLICY IF EXISTS "Users can delete their own saved careers" ON public.user_saved_careers;

CREATE POLICY "Users can view their own saved careers"
  ON public.user_saved_careers FOR SELECT TO authenticated
  USING ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can insert their own saved careers"
  ON public.user_saved_careers FOR INSERT TO authenticated
  WITH CHECK ((SELECT auth.uid()) = user_id);

CREATE POLICY "Users can delete their own saved careers"
  ON public.user_saved_careers FOR DELETE TO authenticated
  USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON TABLE public.user_saved_careers FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.user_saved_careers TO authenticated;
GRANT ALL ON TABLE public.user_saved_careers TO service_role;


-- ─── PART 2: Reconcile `public.careers` to Canonical Production UUID Schema ───

DO $$
DECLARE
  _careers_oid oid;
  _dep_fk_count bigint;
  _id_type text;
  _bad_uuid_count bigint;
  _dup_id_count bigint;
  _has_title boolean;
  _has_salary boolean;
  _has_slug boolean;
  _missing_req_count bigint;
  _dup_name_count bigint;
  _bad_demand_count bigint;
BEGIN
  SELECT c.oid INTO _careers_oid
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'careers' AND c.relkind IN ('r', 'p');

  IF _careers_oid IS NULL THEN
    RAISE EXCEPTION 'Required table public.careers does not exist';
  END IF;

  -- Guard: verify zero external FKs still depend on public.careers before type inspection
  SELECT COUNT(*) INTO _dep_fk_count
  FROM pg_catalog.pg_constraint
  WHERE confrelid = _careers_oid AND contype = 'f';
  IF _dep_fk_count > 0 THEN
    RAISE EXCEPTION 'Cannot alter public.careers.id: % external FK constraint(s) still reference public.careers', _dep_fk_count;
  END IF;

  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod) INTO _id_type
  FROM pg_catalog.pg_attribute a
  WHERE a.attrelid = _careers_oid AND a.attname = 'id' AND a.attnum > 0 AND NOT a.attisdropped;

  IF _id_type IS NULL THEN
    RAISE EXCEPTION 'Column public.careers.id not found';
  END IF;

  IF _id_type <> 'uuid' THEN
    -- Validate every existing ID before casting; never silently synthesize new IDs
    SELECT COUNT(*) INTO _bad_uuid_count
    FROM public.careers
    WHERE id IS NULL
       OR btrim(id::text) !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
    IF _bad_uuid_count > 0 THEN
      RAISE EXCEPTION 'Cannot convert public.careers.id (%) to uuid: % row(s) contain NULL or non-UUID values (e.g., car-* mock IDs). Remediate explicitly before running.', _id_type, _bad_uuid_count;
    END IF;

    SELECT COUNT(*) INTO _dup_id_count
    FROM (
      SELECT lower(btrim(id::text)) AS norm_id
      FROM public.careers
      GROUP BY lower(btrim(id::text))
      HAVING COUNT(*) > 1
    ) d;
    IF _dup_id_count > 0 THEN
      RAISE EXCEPTION 'Cannot convert public.careers.id to uuid: % duplicate UUID value(s) detected', _dup_id_count;
    END IF;

    ALTER TABLE public.careers ALTER COLUMN id DROP DEFAULT;
    ALTER TABLE public.careers ALTER COLUMN id TYPE uuid USING btrim(id::text)::uuid;
  END IF;

  ALTER TABLE public.careers ALTER COLUMN id SET NOT NULL;
  ALTER TABLE public.careers ALTER COLUMN id SET DEFAULT gen_random_uuid();

  -- Ensure required columns exist before backfilling legacy values & adding constraints
  ALTER TABLE public.careers
    ADD COLUMN IF NOT EXISTS name text,
    ADD COLUMN IF NOT EXISTS education text,
    ADD COLUMN IF NOT EXISTS salary_entry text,
    ADD COLUMN IF NOT EXISTS last_verified_at timestamp with time zone DEFAULT now();

  -- Migrate any non-empty values from legacy local columns before cleanup
  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _careers_oid AND attname = 'title' AND attnum > 0 AND NOT attisdropped
  ) INTO _has_title;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _careers_oid AND attname = 'salary' AND attnum > 0 AND NOT attisdropped
  ) INTO _has_salary;

  SELECT EXISTS (
    SELECT 1 FROM pg_catalog.pg_attribute
    WHERE attrelid = _careers_oid AND attname = 'slug' AND attnum > 0 AND NOT attisdropped
  ) INTO _has_slug;

  IF _has_title THEN
    EXECUTE 'UPDATE public.careers SET name = btrim(title) WHERE (name IS NULL OR btrim(name) = '''') AND title IS NOT NULL AND btrim(title) <> ''''';
  END IF;

  IF _has_salary THEN
    EXECUTE 'UPDATE public.careers SET salary_entry = btrim(salary) WHERE salary_entry IS NULL AND salary IS NOT NULL AND btrim(salary) <> ''''';
  END IF;

  -- Verify canonical constraints explicitly (fail loudly on invalid data)
  SELECT COUNT(*) INTO _missing_req_count
  FROM public.careers
  WHERE name IS NULL OR btrim(name) = ''
     OR category IS NULL OR btrim(category) = ''
     OR demand IS NULL OR btrim(demand) = ''
     OR education IS NULL OR btrim(education) = '';
  IF _missing_req_count > 0 THEN
    RAISE EXCEPTION 'Cannot enforce NOT NULL constraints on public.careers: % row(s) missing name, category, demand, or education', _missing_req_count;
  END IF;

  SELECT COUNT(*) INTO _bad_demand_count
  FROM public.careers
  WHERE demand NOT IN ('Very High', 'High', 'Medium', 'Low');
  IF _bad_demand_count > 0 THEN
    RAISE EXCEPTION 'Cannot enforce careers_demand_check: % row(s) contain unsupported demand values', _bad_demand_count;
  END IF;

  SELECT COUNT(*) INTO _dup_name_count
  FROM (
    SELECT name FROM public.careers GROUP BY name HAVING COUNT(*) > 1
  ) dn;
  IF _dup_name_count > 0 THEN
    RAISE EXCEPTION 'Cannot enforce UNIQUE(name) on public.careers: % duplicate career name(s)', _dup_name_count;
  END IF;

  ALTER TABLE public.careers ALTER COLUMN name SET NOT NULL;
  ALTER TABLE public.careers ALTER COLUMN category SET NOT NULL;
  ALTER TABLE public.careers ALTER COLUMN demand SET NOT NULL;
  ALTER TABLE public.careers ALTER COLUMN education SET NOT NULL;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = _careers_oid AND contype = 'u' AND conname = 'careers_name_key'
  ) THEN
    ALTER TABLE public.careers ADD CONSTRAINT careers_name_key UNIQUE (name);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_catalog.pg_constraint
    WHERE conrelid = _careers_oid AND contype = 'c' AND conname = 'careers_demand_check'
  ) THEN
    ALTER TABLE public.careers
      ADD CONSTRAINT careers_demand_check CHECK (demand IN ('Very High', 'High', 'Medium', 'Low'));
  END IF;

  IF _has_title THEN
    ALTER TABLE public.careers DROP COLUMN IF EXISTS title;
  END IF;
  IF _has_slug THEN
    ALTER TABLE public.careers DROP COLUMN IF EXISTS slug;
  END IF;
  IF _has_salary THEN
    ALTER TABLE public.careers DROP COLUMN IF EXISTS salary;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_careers_category ON public.careers USING btree (category);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_opclass WHERE opcname = 'gin_trgm_ops') THEN
    SET LOCAL search_path = public, extensions;
    CREATE INDEX IF NOT EXISTS idx_careers_name_trgm ON public.careers USING gin (name gin_trgm_ops);
  END IF;
END $$;

-- Restore public catalog read access for `public.careers` (removed in 20261027051607)
ALTER TABLE public.careers ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Careers are viewable by everyone" ON public.careers;
CREATE POLICY "Careers are viewable by everyone"
  ON public.careers
  FOR SELECT
  USING (true);
REVOKE ALL ON TABLE public.careers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.careers TO anon, authenticated;
GRANT ALL ON TABLE public.careers TO service_role;


-- ─── PART 3: Inline Post-Migration Validation Assertions ─────────────────────

DO $$
DECLARE
  _careers_id_type text;
  _usc_slug_type text;
  _usc_has_career_id boolean;
  _usc_bad_slugs bigint;
  _usc_fk_to_careers bigint;
  _careers_select_policies bigint;
BEGIN
  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod) INTO _careers_id_type
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'careers' AND a.attname = 'id' AND NOT a.attisdropped;

  IF _careers_id_type <> 'uuid' THEN
    RAISE EXCEPTION 'Validation failed: public.careers.id expected uuid, got %', _careers_id_type;
  END IF;

  SELECT pg_catalog.format_type(a.atttypid, a.atttypmod) INTO _usc_slug_type
  FROM pg_catalog.pg_attribute a
  JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_slug' AND NOT a.attisdropped;

  IF _usc_slug_type <> 'text' THEN
    RAISE EXCEPTION 'Validation failed: public.user_saved_careers.career_slug expected text, got %', _usc_slug_type;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM pg_catalog.pg_attribute a
    JOIN pg_catalog.pg_class c ON c.oid = a.attrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers' AND a.attname = 'career_id' AND NOT a.attisdropped
  ) INTO _usc_has_career_id;

  IF _usc_has_career_id THEN
    RAISE EXCEPTION 'Validation failed: legacy public.user_saved_careers.career_id column still present';
  END IF;

  SELECT COUNT(*) INTO _usc_fk_to_careers
  FROM pg_catalog.pg_constraint con
  JOIN pg_catalog.pg_class c ON c.oid = con.conrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  JOIN pg_catalog.pg_class ref ON ref.oid = con.confrelid
  JOIN pg_catalog.pg_namespace refn ON refn.oid = ref.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'user_saved_careers'
    AND con.contype = 'f' AND refn.nspname = 'public' AND ref.relname = 'careers';

  IF _usc_fk_to_careers > 0 THEN
    RAISE EXCEPTION 'Validation failed: legacy FK from public.user_saved_careers to public.careers still present';
  END IF;

  SELECT COUNT(*) INTO _usc_bad_slugs
  FROM public.user_saved_careers
  WHERE career_slug IS NULL
     OR btrim(career_slug) = ''
     OR career_slug <> lower(btrim(career_slug))
     OR career_slug ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
     OR career_slug ~* '^car-'
     OR career_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$';

  IF _usc_bad_slugs > 0 THEN
    RAISE EXCEPTION 'Validation failed: % row(s) in public.user_saved_careers contain non-canonical career_slug values', _usc_bad_slugs;
  END IF;

  SELECT COUNT(*) INTO _careers_select_policies
  FROM pg_catalog.pg_policies
  WHERE schemaname = 'public' AND tablename = 'careers' AND cmd = 'SELECT';

  IF _careers_select_policies < 1 THEN
    RAISE EXCEPTION 'Validation failed: public.careers lacks a public SELECT RLS policy';
  END IF;
END $$;

COMMIT;
