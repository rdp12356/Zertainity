#!/usr/bin/env bash
# Disposable local Postgres rehearsal. No external DB URL, live user data or secrets.
set -euo pipefail
umask 077
tmp=$(mktemp -d)
source="zertainity-backup-source-$$"
target="zertainity-backup-target-$$"
cleanup() { docker rm -f -v "$source" "$target" >/dev/null 2>&1 || true; rm -rf -- "$tmp"; }
trap cleanup EXIT
export POSTGRES_PASSWORD=$(openssl rand -hex 32)
for container in "$source" "$target"; do
  docker run --detach --name "$container" --env POSTGRES_PASSWORD postgres:17 >/dev/null
  ready=false
  for ((i=0;i<60;i++)); do
    if docker exec "$container" pg_isready -h 127.0.0.1 -U postgres >/dev/null 2>&1; then ready=true; break; fi
    sleep 1
  done
  [[ "$ready" = true ]]
  docker exec "$container" psql -U postgres -v ON_ERROR_STOP=1 -c "CREATE ROLE synthetic_student NOLOGIN" >/dev/null
done
docker exec -i "$source" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
CREATE TABLE public.synthetic_assessments (id int primary key, owner_name text, result text);
INSERT INTO public.synthetic_assessments VALUES (1,'A','sample'),(2,'B','sample');
ALTER TABLE public.synthetic_assessments ENABLE ROW LEVEL SECURITY;
GRANT SELECT ON public.synthetic_assessments TO synthetic_student;
CREATE POLICY owned ON public.synthetic_assessments FOR SELECT TO synthetic_student USING (owner_name = current_setting('app.synthetic_owner', true));
SQL
age-keygen -o "$tmp/restore.key" >/dev/null 2>&1
recipient=$(age-keygen -y "$tmp/restore.key")
docker exec "$source" pg_dump -U postgres --format=custom postgres | age -r "$recipient" -o "$tmp/backup.dump.age"
test -s "$tmp/backup.dump.age"
age -d -i "$tmp/restore.key" "$tmp/backup.dump.age" | docker exec -i "$target" pg_restore -U postgres --exit-on-error --dbname=postgres
docker exec -i "$target" psql -U postgres -v ON_ERROR_STOP=1 <<'SQL'
DO $$ BEGIN
 IF (SELECT count(*) FROM public.synthetic_assessments) <> 2 THEN RAISE EXCEPTION 'restore incomplete'; END IF;
END $$;
SET ROLE synthetic_student;
SELECT set_config('app.synthetic_owner','A',false);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.synthetic_assessments) <> 1 OR NOT EXISTS(SELECT 1 FROM public.synthetic_assessments WHERE owner_name='A') THEN RAISE EXCEPTION 'restored RLS failed'; END IF;
END $$;
RESET ROLE;
SQL
echo "PASS: encrypted synthetic backup restored, rows and RLS checked"
