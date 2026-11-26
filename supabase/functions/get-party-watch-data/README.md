# get-party-watch-data

Friends & family watch gate (Phase 5).

1. Accepts `{ "code": "<hex>" }` (POST)
2. Verifies `watch_links` server-side (`expires_at`, `revoked_at`) with the service role
3. Rate-limits per IP / code prefix
4. Returns only party name, sharing members' `current_positions`, and latest SOS

Deploy:

```bash
supabase functions deploy get-party-watch-data --no-verify-jwt
```

The `web-watch/` viewer must call this with plain `fetch` — it must **not** hold
a Supabase client with table access.

Do not add a generic RLS "code matches" policy on `watch_links`.
