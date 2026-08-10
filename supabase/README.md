# Supabase backend

`schema.sql` is the authoritative definition and runs unmodified against a fresh
Supabase project. Everything in it is exercised by a test suite that runs on a
throwaway local Postgres.

```bash
supabase/tests/run.sh      # spins up Postgres 16, applies the schema, runs 23 checks
```

## Applying it

1. **`schema.sql`** — tables, helpers, RPCs, triggers, RLS, grants, and the
   Realtime publication. Run it as the initial migration.
2. **`cron.sql`** — retention scheduling. Needs pg_cron enabled first
   (Dashboard → Database → Extensions). Separate file because the schema must
   stay runnable without it.
3. **Database webhook** — `sos_events` insert → the `notify-sos` Edge Function.
   Set up in the dashboard; there is no SQL for it.

Once the project is live, further changes go in `migrations/` as timestamped
files. `schema.sql` is the initial migration, not a parallel copy to keep in
sync — don't edit it after the first deploy.

## The three things that are easy to get wrong

**Policy recursion.** A policy on `memberships` that queries `memberships`
raises `infinite recursion detected in policy for relation "memberships"`. Every
policy here goes through `is_party_member()` and friends, which are
`security definer` and so bypass RLS on their inner query. This is verified — the
suite proves the helper version works, and swapping in the naive version
reproduces the error.

**Joining is a chicken-and-egg.** To insert your membership row you would have to
already be a member, so there is deliberately **no insert policy on
`memberships`**. Joining goes through `join_party()`, creating goes through
`create_party()`. Both are `security definer`.

**`join_party()` returns a status, it does not raise.** Raising would abort the
transaction and roll back the `join_attempts` row the rate limiter depends on.

```
select public.join_party('K7QP2M4X', 'Alice');
-- {"status": "joined", "party_id": "…"}
-- {"status": "invalid_or_expired_code"}
-- {"status": "rate_limited"}
-- {"status": "not_authenticated"}
```

Rate limiting is per-user and per-code, 10 failures in 15 minutes. The database
cannot see the caller's IP, so per-IP limiting still has to happen at the Edge
Function layer — anonymous sign-in makes accounts free.

## Client-facing RPCs

| Function | Returns | Notes |
|---|---|---|
| `create_party(name, display_name, expires_in)` | `(party_id, invite_code)` | Caller becomes owner. Default expiry 48h |
| `join_party(invite_code, display_name)` | `jsonb` status | Case-insensitive. Idempotent — re-joining updates the display name |
| `leave_party(party_id)` | `void` | Sets `left_at` and deletes the position row, so no stale pin |
| `delete_my_data()` | `jsonb` counts | The Profile deletion path |

## Access model at a glance

- **anon gets nothing.** No table grants at all. An anonymous session upgrades to
  `authenticated` on sign-in, and the watch viewer never holds a Supabase client.
- **Positions** are visible to the party, except that a member who sets
  `is_sharing = false` disappears from everyone's map while still seeing their own.
- **`location_pings` is own-rows-only.** Opening full movement history to the whole
  party is the v2 breadcrumb feature and should be a deliberate decision.
- **`watch_links` is owner-only** and unreachable by anon, so codes cannot be
  brute-forced against the table. Watch mode goes through the
  `get-party-watch-data` Edge Function on the service role.
- **`messages.type = 'system'`** is not insertable by clients. Those come from the
  `sos_posts_system_message` trigger, so a five-person party gets one message
  rather than five — and gets it even when every app is backgrounded.

## Tests

`tests/run.sh` needs the Postgres server binaries (`apt install postgresql-16`,
or set `PGBIN`). It creates a temporary cluster, applies
`tests/bootstrap_local.sql` to stub the `auth` schema Supabase would provide,
applies `schema.sql`, and runs `tests/rls_test.sql`. Non-zero exit means a check
failed.

The suite has been mutation-tested: disabling RLS on `current_positions`,
dropping the SOS trigger, loosening the message policy to allow `'system'`, and
removing the `is_sharing` condition are each caught by the specific check written
for them.
