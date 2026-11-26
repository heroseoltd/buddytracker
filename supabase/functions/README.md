# Supabase Edge Functions

| Function | Phase | Role |
|---|---|---|
| [`notify-sos`](./notify-sos/) | 1 / 3 | DB webhook on `sos_events` insert → Expo Push |
| [`notify-message`](./notify-message/) | 4 | DB webhook on `messages` insert → Expo Push (not SOS system lines) |
| [`get-party-watch-data`](./get-party-watch-data/) | 5 | Watch-link gate; positions + SOS only |

## get-party-watch-data setup

1. `supabase functions deploy get-party-watch-data --no-verify-jwt`
2. Point `web-watch/` at the project URL (`VITE_SUPABASE_URL`)
3. App Profile creates `watch_links` rows; share `EXPO_PUBLIC_WATCH_BASE_URL/?c=…`

## notify-sos setup

1. Deploy: `supabase functions deploy notify-sos --no-verify-jwt`
   (`SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` are injected automatically.)
2. Optional: `supabase secrets set EXPO_ACCESS_TOKEN=...`
3. Apply webhook migration `supabase/migrations/20260811172000_notify_sos_webhook.sql`
   (`sos_events` INSERT → `net.http_post` → this function).
4. App registers Expo push tokens via `lib/push.ts` (native device only).

## notify-message setup

1. Deploy: `supabase functions deploy notify-message --no-verify-jwt`
2. Apply webhook migration `supabase/migrations/20260813140000_notify_message_webhook.sql`
   (`messages` INSERT → this function; `system` rows are skipped).

## Webhook secret (notify-sos and notify-message)

Both functions run with `verify_jwt` off, so anyone can POST to them. They
re-read the row by id and ignore everything else in the body, which stops forged
content. A shared secret stops replays of real rows as well.

Do these **in this order** — setting the function secret before the database
sends it would make every push fail with 401:

1. Apply `supabase/migrations/20261125120000_lockdown_grants_roles_webhooks.sql`.
2. In the SQL editor: `select vault.create_secret('<long random string>', 'webhook_secret');`
3. Redeploy both functions (`--no-verify-jwt`).
4. Last: `supabase secrets set WEBHOOK_SECRET=<the same string>`.

To check: raise a test SOS, then look at `net._http_response` for a 200 and at
the function logs. A `WEBHOOK_SECRET is not set` warning in the logs means step 4
has not been done.
