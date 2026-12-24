#!/usr/bin/env bash
# Runs only against a newly created, disposable container; never reads a production URL.
set -euo pipefail
container="zertainity-load-$$"
tmp=$(mktemp -d)
trap 'docker rm -f -v "$container" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
export POSTGRES_PASSWORD=$(openssl rand -hex 32)
docker run -d --name "$container" --env POSTGRES_PASSWORD postgres:17 >/dev/null
ready=false
for i in $(seq 1 60); do
  if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then ready=true; break; fi
  sleep 1
done
test "$ready" = true
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE ROLE synthetic_student NOLOGIN;
CREATE TABLE assessments (id bigint PRIMARY KEY, user_id integer NOT NULL, payload text NOT NULL);
INSERT INTO assessments SELECT i, ((i-1)/10)+1, repeat('synthetic', 10) FROM generate_series(1,1000000) i;
CREATE INDEX assessments_user_idx ON assessments(user_id);
ALTER TABLE assessments ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON assessments TO synthetic_student;
CREATE POLICY own_rows ON assessments FOR SELECT TO synthetic_student
  USING (user_id = (SELECT current_setting('app.synthetic_user',true)::int));
ANALYZE assessments;
SET ROLE synthetic_student;
SELECT set_config('app.synthetic_user','1',false);
DO $$ BEGIN
  IF (SELECT count(*) FROM assessments) <> 10 OR EXISTS (SELECT 1 FROM assessments WHERE user_id=2) THEN
    RAISE EXCEPTION 'RLS isolation failed';
  END IF;
END $$;
RESET ROLE;
SQL
cat > "$tmp/read.sql" <<'SQL'
\set uid random(1,100000)
BEGIN;
SET LOCAL ROLE synthetic_student;
SELECT set_config('app.synthetic_user', :uid::text, true);
SELECT count(*) FROM assessments WHERE user_id=:uid;
COMMIT;
SQL
docker cp "$tmp/read.sql" "$container:/tmp/read.sql"
# Bounded concurrency and duration: baseline, not a claim of production capacity.
docker exec "$container" pgbench -U postgres -n -c 20 -j 4 -T 20 -f /tmp/read.sql postgres | tee "$tmp/result"
grep -Eq 'number of failed transactions: 0([^0-9]|$)' "$tmp/result"
grep -Eq 'number of transactions actually processed: [1-9][0-9]*' "$tmp/result"
grep -E 'latency average|tps =' "$tmp/result"
