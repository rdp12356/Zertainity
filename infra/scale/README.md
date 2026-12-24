# Scaling gates

Keep PostgreSQL/Supabase as the sole authoritative student database. Use Cloudflare caching for static public content; never shared-cache user assessments, auth responses, signed URLs, or admin data. Existing public asset cache directives and AI context caps are retained.

- Four missing FK column indexes were created on the managed database and their definitions verified; the actual recorded migration is synced into this repository.
- `rls-optimization-candidate.sql` captures 35 live policy candidates. It guards every original definition and wraps only direct auth.uid() calls. Apply as one transaction **only after** a full isolated app migration/role-matrix test and recoverable production backup; do not apply this file as an automatic migration. No broad grants or security policy removal. Other permissive-policy overlap, unused and duplicate indexes require workload and authorization review before removal.
- Synthetic workflow seeds one million fake assessment rows, verifies owner isolation and runs a bounded 20-connection PostgreSQL read baseline. No network production target, real student data, or credentials. It is not a million simultaneous-user test, nor an API benchmark.
- Next: private encrypted database backup + verified restore; persistent isolated staging with auth/Edge/PDF integration; representative burst/ramp/soak benchmarks on staged API; size and budget from p95/p99 latency, errors, pool saturation, CPU, memory, and provider usage.
- Add durable jobs and public-data KV/cache only when representative workload justifies them. Do not add a new production datastore or a paid product without cost approval.
