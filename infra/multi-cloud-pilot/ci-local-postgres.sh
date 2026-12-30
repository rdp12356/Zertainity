#!/usr/bin/env bash
# Run only on a throwaway GitHub-hosted Ubuntu runner. Never against a remote DB.
set -euo pipefail
if [[ "${GITHUB_ACTIONS:-}" != true || "${RUNNER_ENVIRONMENT:-}" != github-hosted ]]; then
  echo "This check requires an ephemeral GitHub-hosted runner" >&2; exit 1
fi
cd "$(dirname "$0")"
sudo systemctl start postgresql.service
# Explicit Unix socket and clean environment: never use application secrets,
# DATABASE_URL, PGHOST, a production project, or a cloud credential.
psql_local() {
  sudo -u postgres env -i PATH=/usr/bin:/bin PGOPTIONS='-c zertainity.ci_isolated=on' \
    psql -X -h /var/run/postgresql -d postgres -v ON_ERROR_STOP=1 "$@"
}
psql_local < ci-local-auth-schema.sql
for file in staging-registry.sql staging-challenges.sql staging-gateway-role.sql \
  staging-native-auth.sql staging-revocation-intents.sql staging-workos-session-intents.sql \
  staging-newsletter-consent.sql staging-session-gate.sql staging-newsletter-deliveries.sql staging-link-rate-limit.sql staging-newsletter-outbox.sql staging-disconnect.sql staging-revocation-gate.sql staging-newsletter-campaign.sql staging-email-router.sql staging-auth-admission.sql staging-security-overview.sql; do
  echo "::group::Apply isolated $file"
  psql_local < "$file"
  echo "::endgroup::"
done
for file in staging-registry-check.sql staging-challenges-check.sql staging-native-auth-check.sql \
  staging-revocation-intents-check.sql staging-workos-session-intents-check.sql \
  staging-newsletter-consent-check.sql staging-session-gate-check.sql staging-newsletter-deliveries-check.sql staging-link-rate-limit-check.sql staging-newsletter-outbox-check.sql staging-disconnect-check.sql staging-revocation-gate-check.sql staging-newsletter-campaign-check.sql staging-email-router-check.sql staging-auth-admission-check.sql staging-security-overview-check.sql; do
  if [[ "$file" == staging-auth-admission-check.sql ]]; then
    sec=$((10#$(date +%S))); if (( sec >= 55 )); then sleep $((61-sec)); fi
  fi
  echo "::group::Execute $file"
  psql_local < "$file"
  echo "::endgroup::"
done
# Check a real cross-connection race: atomically consuming a challenge must
# produce exactly one result across two concurrent transactions.
psql_local <<'SQL'
insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
values('00000000-0000-4000-8000-000000001901','ci-race@example.invalid',now(),now(),now(),'authenticated','authenticated');
insert into auth.sessions(id,user_id,created_at,updated_at)
values('00000000-0000-4000-8000-000000001902','00000000-0000-4000-8000-000000001901',now(),now());
insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled)
values('00000000-0000-4000-8000-000000001901',true);
insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
values('firebase','https://securetoken.google.com/zertainity-staging','ci-race-provider','00000000-0000-4000-8000-000000001901');
grant zertainity_auth_gateway to postgres with set true;
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_start(repeat('a',64),repeat('b',64),'firebase',
 '00000000-0000-4000-8000-000000001901','00000000-0000-4000-8000-000000001902');
reset role;
SQL
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
for i in 1 2; do
  psql_local -Atq <<'SQL' >"$tmp/consume-$i" &
set role zertainity_auth_gateway;
select count(*) from zertainity_auth_pilot.gateway_consume(repeat('a',64),repeat('b',64));
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/consume-* | xargs)" = "0 1"
echo "Concurrent challenge consumption: exactly one winner"
# Prepare a session and exact approved link; the next transaction revokes
# the session before committing. The racing link must never return success.
psql_local -Atq >"$tmp/revoke" <<'SQL' &
begin;
delete from auth.sessions where id='00000000-0000-4000-8000-000000001902';
\echo session-delete-locked
select pg_sleep(1);
commit;
SQL
revoker=$!
for i in {1..50}; do
  if grep -q '^session-delete-locked$' "$tmp/revoke"; then break; fi
  sleep .05
done
grep -q '^session-delete-locked$' "$tmp/revoke"
decision="$(psql_local -Atq <<'SQL'
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_link('firebase','https://securetoken.google.com/zertainity-staging',
 'ci-race-provider','00000000-0000-4000-8000-000000001901','00000000-0000-4000-8000-000000001902');
SQL
)"
wait "$revoker"
test "$decision" = f
echo "Concurrent session revocation: link denied"
# Race disconnect against the same canonical link.
psql_local -Atq <<'SQL'
insert into auth.sessions(id,user_id,created_at,updated_at)
values('00000000-0000-4000-8000-000000001902','00000000-0000-4000-8000-000000001901',now(),now());
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_link('firebase','https://securetoken.google.com/zertainity-staging',
 'ci-race-provider','00000000-0000-4000-8000-000000001901','00000000-0000-4000-8000-000000001902');
SQL
psql_local -Atq >"$tmp/disconnect" <<'SQL' &
begin;
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_disconnect('firebase','00000000-0000-4000-8000-000000001901','00000000-0000-4000-8000-000000001902');
\echo disconnect-locked
select pg_sleep(1);
commit;
SQL
disconnector=$!
for i in {1..50}; do
  if grep -q '^disconnect-locked$' "$tmp/disconnect"; then break; fi
  sleep .05
done
grep -q '^disconnect-locked$' "$tmp/disconnect"
decision="$(psql_local -Atq <<'SQL'
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_link('firebase','https://securetoken.google.com/zertainity-staging',
 'ci-race-provider','00000000-0000-4000-8000-000000001901','00000000-0000-4000-8000-000000001902');
SQL
)"
wait "$disconnector"
grep -q '^t$' "$tmp/disconnect"
test "$decision" = f
echo "Concurrent disconnect: racing link denied"
# Concurrent reservations against one key: prefill to one below limit, then
# assert exactly one winner across independent DB connections. Prevent a test
# starting in the last seconds of a fixed minute (not production behavior).
sec=$((10#$(date +%S)))
if (( sec >= 56 )); then sleep $((61-sec)); fi
psql_local -Atq <<'SQL'
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_rate_limit('link-start',repeat('e',64)) from generate_series(1,5);
SQL
for i in 1 2; do
  psql_local -Atq <<'SQL' >"$tmp/rate-$i" &
set role zertainity_auth_gateway;
select zertainity_auth_pilot.gateway_rate_limit('link-start',repeat('e',64));
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/rate-* | xargs)" = "f t"
echo "Concurrent rate reservation: exactly one winner"
psql_local -Atq <<'SQL'
delete from zertainity_auth_pilot.link_rate_windows where scope='link-start' and key_hash in ('global',repeat('e',64));
SQL
# Two workers competing for one queued confirmation must not both receive it.
psql_local -Atq <<'SQL'
grant zertainity_newsletter_enqueue,zertainity_newsletter_dispatch to postgres with set true;
set role zertainity_newsletter_enqueue;
select zertainity_newsletter_pilot.enqueue_confirmation('ci-outbox@example.invalid','00000000-0000-4000-8000-000000009901',repeat('f',64),repeat('e',64));
SQL
for i in 1 2; do
  psql_local -Atq <<SQL >"$tmp/outbox-$i" &
set role zertainity_newsletter_dispatch;
select count(*) from zertainity_newsletter_pilot.claim_confirmation('00000000-0000-4000-8000-00000000990$i');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/outbox-* | xargs)" = "0 1"
echo "Concurrent outbox claim: exactly one winner"
psql_local -Atq <<'SQL'
delete from zertainity_newsletter_pilot.consents where email='ci-outbox@example.invalid';
SQL
# Isolated provider intent races: exactly one consume can win; no consume
# can succeed once the canonical native session deletion commits.
psql_local -Atq <<'SQL'
insert into auth.users(id,email,email_confirmed_at,created_at,updated_at,aud,role)
values('00000000-0000-4000-8000-000000002501','ci-revoke-gate@example.invalid',now(),now(),now(),'authenticated','authenticated');
insert into auth.sessions(id,user_id,created_at,updated_at) values('00000000-0000-4000-8000-000000002502','00000000-0000-4000-8000-000000002501',now(),now());
insert into zertainity_auth_pilot.native_eligible(canonical_id,enabled) values('00000000-0000-4000-8000-000000002501',true);
insert into zertainity_auth_pilot.approvals(provider,issuer,subject,canonical_id)
values('firebase','https://securetoken.google.com/zertainity-staging','ci-revoke-gate','00000000-0000-4000-8000-000000002501'),('workos','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','00000000-0000-4000-8000-000000002501');
insert into zertainity_auth_pilot.links(provider,issuer,subject,canonical_id)
values('firebase','https://securetoken.google.com/zertainity-staging','ci-revoke-gate','00000000-0000-4000-8000-000000002501'),('workos','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','00000000-0000-4000-8000-000000002501');
grant zertainity_auth_revoke_bridge,zertainity_workos_session_bridge to postgres with set true;
do $setup$
begin
  if not zertainity_auth_pilot.create_revocation_intent(repeat('a',64),repeat('b',64),'revoke-all-firebase-sessions','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://securetoken.google.com/zertainity-staging','ci-revoke-gate')
    or not zertainity_auth_pilot.create_revocation_intent(repeat('c',64),repeat('b',64),'revoke-all-firebase-sessions','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://securetoken.google.com/zertainity-staging','ci-revoke-gate')
    or not zertainity_auth_pilot.create_workos_session_intent(repeat('a',64),repeat('b',64),'revoke-one-workos-session','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','session_ci')
    or not zertainity_auth_pilot.create_workos_session_intent(repeat('c',64),repeat('b',64),'revoke-one-workos-session','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','session_ci')
    then raise exception 'provider intent setup failed'; end if;
end;
$setup$;
SQL
for i in 1 2; do
  psql_local -Atq <<'SQL' >"$tmp/firebase-consume-$i" &
set role zertainity_auth_revoke_bridge;
select count(*) from zertainity_auth_pilot.consume_revocation_intent(repeat('a',64),repeat('b',64),'revoke-all-firebase-sessions','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://securetoken.google.com/zertainity-staging','ci-revoke-gate');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/firebase-consume-* | xargs)" = "0 1"
for i in 1 2; do
  psql_local -Atq <<'SQL' >"$tmp/workos-consume-$i" &
set role zertainity_workos_session_bridge;
select zertainity_auth_pilot.consume_workos_session_intent(repeat('a',64),repeat('b',64),'revoke-one-workos-session','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','session_ci');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/workos-consume-* | xargs)" = "f t"
echo "Concurrent provider intent consumption: exactly one winner each"
psql_local -Atq >"$tmp/provider-delete" <<'SQL' &
begin;
delete from auth.sessions where id='00000000-0000-4000-8000-000000002502';
\echo provider-session-delete-locked
select pg_sleep(1);
commit;
SQL
revoker=$!
for i in {1..50}; do
  if grep -q '^provider-session-delete-locked$' "$tmp/provider-delete"; then break; fi
  sleep .05
done
grep -q '^provider-session-delete-locked$' "$tmp/provider-delete"
psql_local -Atq >"$tmp/firebase-denied" <<'SQL' &
set role zertainity_auth_revoke_bridge;
select count(*) from zertainity_auth_pilot.consume_revocation_intent(repeat('c',64),repeat('b',64),'revoke-all-firebase-sessions','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://securetoken.google.com/zertainity-staging','ci-revoke-gate');
SQL
pids[1]=$!
psql_local -Atq >"$tmp/workos-denied" <<'SQL' &
set role zertainity_workos_session_bridge;
select zertainity_auth_pilot.consume_workos_session_intent(repeat('c',64),repeat('b',64),'revoke-one-workos-session','00000000-0000-4000-8000-000000002501','00000000-0000-4000-8000-000000002502','https://api.workos.com/user_management/client_01MASPQZ98FNZNXQ5S989QH13M','user_cirevokegate','session_ci');
SQL
pids[2]=$!
wait "$revoker"
wait "${pids[1]}"
wait "${pids[2]}"
test "$(cat "$tmp/firebase-denied")" = 0
test "$(cat "$tmp/workos-denied")" = f
echo "Concurrent canonical logout: both provider revocation intents denied"
psql_local -Atq <<'SQL'
delete from auth.users where id='00000000-0000-4000-8000-000000002501';
SQL
# A real withdrawal transaction wins against a racing authorization.
psql_local -Atq <<'SQL'
insert into zertainity_newsletter_pilot.campaigns(id,content_hash,enabled) values('00000000-0000-4000-8000-000000002621',repeat('a',64),true);
do $setup$
begin
 if not zertainity_newsletter_pilot.request_consent('ci-campaign@example.invalid','00000000-0000-4000-8000-000000002622',repeat('1',64),repeat('2',64),true)
 or not zertainity_newsletter_pilot.confirm_consent(repeat('1',64))
 or not zertainity_newsletter_pilot.enqueue_campaign('00000000-0000-4000-8000-000000002621','ci-campaign@example.invalid') then
 raise exception 'Campaign race fixture failed'; end if;
end;
$setup$;
grant zertainity_newsletter_campaign_dispatch to postgres with set true;
SQL
for i in 1 2; do
  psql_local -Atq <<SQL >"$tmp/campaign-claim-$i" &
set role zertainity_newsletter_campaign_dispatch;
select job_id||'|'||'00000000-0000-4000-8000-00000000263$i' from zertainity_newsletter_pilot.claim_campaign('00000000-0000-4000-8000-000000002621',repeat('a',64),'00000000-0000-4000-8000-00000000263$i');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(cat "$tmp"/campaign-claim-* | wc -l | xargs)" = 1
IFS='|' read -r campaign_job campaign_lease < <(cat "$tmp"/campaign-claim-*)
echo "Concurrent campaign claim: exactly one winner"
psql_local -Atq >"$tmp/campaign-withdraw" <<'SQL' &
begin;
select zertainity_newsletter_pilot.withdraw_consent(repeat('2',64));
\echo campaign-withdraw-locked
select pg_sleep(1);
commit;
SQL
withdrawer=$!
for i in {1..50}; do
  if grep -q '^campaign-withdraw-locked$' "$tmp/campaign-withdraw"; then break; fi
  sleep .05
done
grep -q '^campaign-withdraw-locked$' "$tmp/campaign-withdraw"
decision="$(psql_local -Atq -v job="$campaign_job" -v lease="$campaign_lease" <<'SQL'
set role zertainity_newsletter_campaign_dispatch;
select zertainity_newsletter_pilot.authorize_campaign(:'job'::uuid,'00000000-0000-4000-8000-000000002621',repeat('a',64),:'lease'::uuid,repeat('2',64));
SQL
)"
wait "$withdrawer"
test "$decision" = f
echo "Concurrent newsletter withdrawal: campaign authorization denied"
psql_local -Atq <<'SQL'
delete from zertainity_newsletter_pilot.consents where email='ci-campaign@example.invalid';
delete from zertainity_newsletter_pilot.campaigns where id='00000000-0000-4000-8000-000000002621';
SQL

# Race two independent jobs against the final quota slot.
psql_local -Atq <<'SQL'
update zertainity_email_pilot.providers set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '1 hour',quota_hour=1 where id='sendpulse';
insert into zertainity_email_pilot.jobs(id,email,kind,content_hash,expires_at) values
('00000000-0000-4000-8000-000000002891','quota-one@example.invalid','transactional',repeat('a',64),now()+interval '10 minutes'),
('00000000-0000-4000-8000-000000002892','quota-two@example.invalid','transactional',repeat('a',64),now()+interval '10 minutes');
grant zertainity_email_dispatch to postgres with set true;
SQL
for i in 1 2; do
  psql_local -Atq <<SQL >"$tmp/email-quota-$i" &
set role zertainity_email_dispatch;
select zertainity_email_pilot.reserve('00000000-0000-4000-8000-00000000289$i',repeat('a',64),'sendpulse','00000000-0000-4000-8000-00000000290$i');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/email-quota-* | xargs)" = "reserved unavailable"
echo "Concurrent email quota reservation: exactly one winner"
psql_local -Atq <<'SQL'
delete from zertainity_email_pilot.attempts where job_id in ('00000000-0000-4000-8000-000000002891','00000000-0000-4000-8000-000000002892');
delete from zertainity_email_pilot.jobs where id in ('00000000-0000-4000-8000-000000002891','00000000-0000-4000-8000-000000002892');
update zertainity_email_pilot.providers set enabled=false,attested_at=null,attested_until=null,quota_hour=max_hour where id='sendpulse';
SQL
# Two independent sessions compete for the last staging authentication attempt.
sec=$((10#$(date +%S)))
if (( sec >= 55 )); then sleep $((61-sec)); fi
psql_local -Atq <<'SQL'
update zertainity_auth_pilot.admission_policy set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '30 minutes' where provider='firebase';
grant zertainity_auth_probe,zertainity_auth_admission to postgres with set true;
set role zertainity_auth_probe;
select zertainity_auth_pilot.publish_admission_health('firebase','healthy',now(),now(),50,100);
reset role;
insert into zertainity_auth_pilot.admission_counts(scope,period,bucket,used) values
('global','minute',date_trunc('minute',now()),7),('firebase','minute',date_trunc('minute',now()),7),
('global','day',date_trunc('day',now() at time zone 'UTC') at time zone 'UTC',7),
('firebase','day',date_trunc('day',now() at time zone 'UTC') at time zone 'UTC',7);
SQL
for i in 1 2; do
  psql_local -Atq <<'SQL' >"$tmp/auth-admission-$i" &
set role zertainity_auth_admission;
select zertainity_auth_pilot.reserve_auth_admission('firebase','student-signup');
SQL
  pids[$i]=$!
done
wait "${pids[1]}"
wait "${pids[2]}"
test "$(sort "$tmp"/auth-admission-* | xargs)" = "f t"
echo "Concurrent authentication admission: exactly one winner"
psql_local -Atq <<'SQL'
delete from zertainity_auth_pilot.admission_counts;
delete from zertainity_auth_pilot.admission_health;
update zertainity_auth_pilot.admission_policy set enabled=false,attested_at=null,attested_until=null where provider='firebase';
SQL

# Bounded burst across three providers, with independent DB connections.
# No authentication request leaves this disposable runner. These limits are
# pilot admission attempts, not claims about production throughput or MAU.
sec=$((10#$(date +%S)))
if (( sec >= 45 )); then sleep $((61-sec)); fi
burst_minute="$(date -u +%Y%m%d%H%M)"
burst_started=$SECONDS
psql_local -Atq <<'SQL'
update zertainity_auth_pilot.admission_policy set enabled=true,attested_at=now()-interval '1 minute',attested_until=now()+interval '30 minutes';
set role zertainity_auth_probe;
select zertainity_auth_pilot.publish_admission_health(provider,'healthy',now(),now(),50,100)
  from (values ('supabase'),('firebase'),('workos')) as p(provider);
SQL
# Twelve connections each reserve three times. Rotate the first provider so
# no single client ordering biases every worker. Each statement autocommits.
for i in {1..12}; do
  case $((i%3)) in
    0) order=(supabase firebase workos);;
    1) order=(firebase workos supabase);;
    2) order=(workos supabase firebase);;
  esac
  {
    printf 'set role zertainity_auth_admission;\n'
    for provider in "${order[@]}"; do
      printf "select '%s|' || zertainity_auth_pilot.reserve_auth_admission('%s','linked-recovery')::text;\n" "$provider" "$provider"
    done
  } | psql_local -Atq >"$tmp/auth-burst-$i" &
  pids[$i]=$!
done
for i in {1..12}; do wait "${pids[$i]}"; done
test "$(date -u +%Y%m%d%H%M)" = "$burst_minute"
test "$((SECONDS-burst_started))" -le 15
test "$(cat "$tmp"/auth-burst-* | wc -l | xargs)" = 36
test "$(grep -h -c '|true Its FK-based pilot rows cascade.
psql_local <<'SQL'
delete from auth.users where id='00000000-0000-4000-8000-000000001901';
do $verify$
begin
  if exists(select 1 from auth.users) or exists(select 1 from auth.sessions)
    or exists(select 1 from zertainity_auth_pilot.approvals)
    or exists(select 1 from zertainity_auth_pilot.links)
    or exists(select 1 from zertainity_auth_pilot.challenges)
    or exists(select 1 from zertainity_auth_pilot.native_eligible)
    or exists(select 1 from zertainity_auth_pilot.reconnect_blocks)
    or exists(select 1 from zertainity_auth_pilot.link_rate_windows)
    or exists(select 1 from zertainity_auth_pilot.admission_policy where enabled)
    or exists(select 1 from zertainity_auth_pilot.admission_health)
    or exists(select 1 from zertainity_auth_pilot.admission_counts)
    or exists(select 1 from zertainity_auth_pilot.revocation_intents)
    or exists(select 1 from zertainity_auth_pilot.workos_session_intents)
    or exists(select 1 from zertainity_newsletter_pilot.consents)
    or exists(select 1 from zertainity_newsletter_pilot.campaigns)
    or exists(select 1 from zertainity_newsletter_pilot.campaign_messages)
    or exists(select 1 from zertainity_newsletter_pilot.confirmation_outbox)
    or exists(select 1 from zertainity_newsletter_pilot.consent_events)
    or exists(select 1 from zertainity_newsletter_pilot.deliveries)
    or exists(select 1 from zertainity_newsletter_pilot.suppression_events)
    or exists(select 1 from zertainity_email_pilot.jobs)
    or exists(select 1 from zertainity_email_pilot.attempts)
    or exists(select 1 from zertainity_email_pilot.suppressions)
    or exists(select 1 from zertainity_email_pilot.providers where enabled)
    or exists(select 1 from pg_roles where (rolname like 'zertainity_email_%' or rolname like 'zertainity_auth_%' or rolname like 'zertainity_newsletter_%' or rolname='zertainity_workos_session_bridge') and rolcanlogin)
    then raise exception 'CI fixture cleanup or NOLOGIN boundary failed'; end if;
end;
$verify$;
SQL
echo "All isolated SQL regressions and cleanup passed"

 "$tmp"/auth-burst-* | awk '{s+=$1} END {print s}')" = 20
test "$(grep -h -c '|false Its FK-based pilot rows cascade.
psql_local <<'SQL'
delete from auth.users where id='00000000-0000-4000-8000-000000001901';
do $verify$
begin
  if exists(select 1 from auth.users) or exists(select 1 from auth.sessions)
    or exists(select 1 from zertainity_auth_pilot.approvals)
    or exists(select 1 from zertainity_auth_pilot.links)
    or exists(select 1 from zertainity_auth_pilot.challenges)
    or exists(select 1 from zertainity_auth_pilot.native_eligible)
    or exists(select 1 from zertainity_auth_pilot.reconnect_blocks)
    or exists(select 1 from zertainity_auth_pilot.link_rate_windows)
    or exists(select 1 from zertainity_auth_pilot.admission_policy where enabled)
    or exists(select 1 from zertainity_auth_pilot.admission_health)
    or exists(select 1 from zertainity_auth_pilot.admission_counts)
    or exists(select 1 from zertainity_auth_pilot.revocation_intents)
    or exists(select 1 from zertainity_auth_pilot.workos_session_intents)
    or exists(select 1 from zertainity_newsletter_pilot.consents)
    or exists(select 1 from zertainity_newsletter_pilot.campaigns)
    or exists(select 1 from zertainity_newsletter_pilot.campaign_messages)
    or exists(select 1 from zertainity_newsletter_pilot.confirmation_outbox)
    or exists(select 1 from zertainity_newsletter_pilot.consent_events)
    or exists(select 1 from zertainity_newsletter_pilot.deliveries)
    or exists(select 1 from zertainity_newsletter_pilot.suppression_events)
    or exists(select 1 from zertainity_email_pilot.jobs)
    or exists(select 1 from zertainity_email_pilot.attempts)
    or exists(select 1 from zertainity_email_pilot.suppressions)
    or exists(select 1 from zertainity_email_pilot.providers where enabled)
    or exists(select 1 from pg_roles where (rolname like 'zertainity_email_%' or rolname like 'zertainity_auth_%' or rolname like 'zertainity_newsletter_%' or rolname='zertainity_workos_session_bridge') and rolcanlogin)
    then raise exception 'CI fixture cleanup or NOLOGIN boundary failed'; end if;
end;
$verify$;
SQL
echo "All isolated SQL regressions and cleanup passed"

 "$tmp"/auth-burst-* | awk '{s+=$1} END {print s}')" = 16
for provider in supabase firebase workos; do
  admitted="$(grep -h -c "^${provider}|true$" "$tmp"/auth-burst-* | awk '{s+=$1} END {print s}')"
  test "$admitted" -le 8
  test "$admitted" -ge 4
  stored="$(psql_local -Atq -v provider="$provider" <<'SQL'
set role zertainity_auth_monitor;
select used_minute||'|'||used_day||'|'||global_minute||'|'||global_day
  from zertainity_auth_pilot.auth_admission_snapshot() where provider=:'provider';
SQL
)"
  test "$stored" = "$admitted|$admitted|20|20"
  echo "Isolated admission burst $provider: $admitted/12 admitted; cap 8"
done
echo "Isolated admission burst: 20/36 admitted, 16 denied; elapsed $((SECONDS-burst_started))s (local harness only)"
psql_local -Atq <<'SQL'
delete from zertainity_auth_pilot.admission_counts;
delete from zertainity_auth_pilot.admission_health;
update zertainity_auth_pilot.admission_policy set enabled=false,attested_at=null,attested_until=null;
SQL

# Remove only the exact synthetic CI identity. Its FK-based pilot rows cascade.
psql_local <<'SQL'
delete from auth.users where id='00000000-0000-4000-8000-000000001901';
do $verify$
begin
  if exists(select 1 from auth.users) or exists(select 1 from auth.sessions)
    or exists(select 1 from zertainity_auth_pilot.approvals)
    or exists(select 1 from zertainity_auth_pilot.links)
    or exists(select 1 from zertainity_auth_pilot.challenges)
    or exists(select 1 from zertainity_auth_pilot.native_eligible)
    or exists(select 1 from zertainity_auth_pilot.reconnect_blocks)
    or exists(select 1 from zertainity_auth_pilot.link_rate_windows)
    or exists(select 1 from zertainity_auth_pilot.admission_policy where enabled)
    or exists(select 1 from zertainity_auth_pilot.admission_health)
    or exists(select 1 from zertainity_auth_pilot.admission_counts)
    or exists(select 1 from zertainity_auth_pilot.revocation_intents)
    or exists(select 1 from zertainity_auth_pilot.workos_session_intents)
    or exists(select 1 from zertainity_newsletter_pilot.consents)
    or exists(select 1 from zertainity_newsletter_pilot.campaigns)
    or exists(select 1 from zertainity_newsletter_pilot.campaign_messages)
    or exists(select 1 from zertainity_newsletter_pilot.confirmation_outbox)
    or exists(select 1 from zertainity_newsletter_pilot.consent_events)
    or exists(select 1 from zertainity_newsletter_pilot.deliveries)
    or exists(select 1 from zertainity_newsletter_pilot.suppression_events)
    or exists(select 1 from zertainity_email_pilot.jobs)
    or exists(select 1 from zertainity_email_pilot.attempts)
    or exists(select 1 from zertainity_email_pilot.suppressions)
    or exists(select 1 from zertainity_email_pilot.providers where enabled)
    or exists(select 1 from pg_roles where (rolname like 'zertainity_email_%' or rolname like 'zertainity_auth_%' or rolname like 'zertainity_newsletter_%' or rolname='zertainity_workos_session_bridge') and rolcanlogin)
    then raise exception 'CI fixture cleanup or NOLOGIN boundary failed'; end if;
end;
$verify$;
SQL
echo "All isolated SQL regressions and cleanup passed"

