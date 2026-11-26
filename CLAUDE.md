# Buddy Tracker — Build Spec

Project context for Claude Code. This is the corrected, implementation-ready spec.

Buddy Tracker keeps a group of people aware of each other's position, altitude and
status while they're outdoors, and lets them raise an alarm. Cross-platform from the
start; subscription monetisation comes later. Five-tab navigation: Map, Buddies, Chat,
Alerts, Profile.

**Framing constraint:** this is a group-awareness tool, not a safety-critical device.
Nothing in the UI or copy should imply the app contacts emergency services on the
user's behalf, or that it can be relied on where a PLB or satellite messenger is the
right answer.

---

## 1. Tech stack

| Layer | Choice | Why |
|---|---|---|
| App framework | Expo (React Native), dev client build — not Expo Go | Keeps Expo tooling and OTA updates while allowing native modules (background location, native map SDKs) that Expo Go can't load |
| Navigation | Expo Router | File-based routing maps cleanly onto the five tabs and the buddy detail dynamic route |
| Backend | Supabase (Postgres, Realtime, Auth, Storage, Edge Functions) | Covers location sync, chat and SOS with no custom server to run |
| Maps | Mapbox (`@rnmapbox/maps`) | Approved. Free tier covers development. Its offline region support is the most production-ready option for RN today. **Verify the offline-download quota terms before Phase 6 — it is metered separately from map loads.** MapLibre is the escape hatch if pricing becomes a problem |
| Background location | `expo-location` + `expo-task-manager` (provisional) | Phase 0 walk deferred — see `DECISION.md`. Build on Expo for Phase 1–2; re-run section 8 / `docs/background-location-test.md` in Phase 3. Adopt Transistorsoft only if that fails |
| Push notifications | Expo Notifications (wraps FCM/APNs) | Android needs an FCM v1 service account key configured in EAS |
| Crash/error reporting | Sentry (`@sentry/react-native`), from Phase 1 | Not optional for an app people take up a hill |
| Watch mode viewer | Static web page (Vite + plain fetch), hosted separately (Vercel/Netlify) | Friends and family shouldn't install anything. Note: it calls one Edge Function, it does **not** get a Supabase client |
| Auth | Supabase Auth, anonymous sign-in on join, optional email upgrade later | No account required to join a party, while still giving each device a stable user id for Realtime and RLS |

### Native build decision

**Decided:** Continuous Native Generation — do *not* commit `ios/` / `android/`.
Express native config through `app.config.ts` plugins. Revisit only if
Transistorsoft (or another native module) forces manual native edits.

---

## 2. Repo structure

```
buddy-tracker/
  app/                          # Expo Router
    (tabs)/
      map.tsx
      buddies.tsx
      chat.tsx
      alerts.tsx
      profile.tsx
    onboarding/
      index.tsx                 # Start a trip / Join with code
      join.tsx
    buddy/
      [id].tsx                  # compass/distance/altitude detail screen
  components/
    PartyMap/
    CompassCard/
    SOSButton/
    ChatThread/
    PresetMessageBar/
  lib/
    supabase.ts
    location.ts                 # GPS + barometer reading, adaptive interval logic
    altitude.ts                 # barometer vs GPS altitude source selection
    bearing.ts                  # distance/bearing between two points
    realtime.ts                 # party channel subscriptions
    queue.ts                    # offline write queue (see section 6)
    mockData.ts                 # fixture data; hooks read from this until Supabase is wired up
  hooks/
    useParty.ts
    usePartyPositions.ts
    useSOS.ts
    useChat.ts
  types/
    party.ts
  supabase/
    migrations/
    schema.sql
    functions/
      join-party/               # (or RPC — see section 3)
      get-party-watch-data/     # verifies watch code + expiry, returns position/status only
      notify-sos/               # DB webhook target → Expo Push API
  web-watch/                    # separate minimal Vite project, read-only watch link
    src/App.tsx
    index.html
  app.config.ts
  eas.json
```

Add `web-watch/` to the Metro blocklist in `metro.config.js` so the RN bundler doesn't
crawl it.

---

## 3. Database schema (Supabase / Postgres)

Live position data and historical breadcrumb data are separate on purpose.
`current_positions` is one row per user per party, upserted on every ping — this is
what the map and buddy list read. `location_pings` is append-only history. **Unlike the
original draft, `location_pings` IS written in MVP:** it is the flush target for the
offline queue (section 6). You cannot replay forty minutes of buffered movement into a
single-row-per-user table.

**The DDL lives in `supabase/schema.sql`** — that file is authoritative and runs
unmodified against a fresh project. It is not reproduced here, so the two cannot drift.
`supabase/README.md` covers how to apply it and how to run the test suite.

| Table | Holds |
|---|---|
| `parties` | Trip, invite code, expiry |
| `memberships` | Who is in a party, display name, role, `is_sharing`, `left_at` |
| `current_positions` | One row per user per party, upserted on every ping. What the map reads |
| `location_pings` | Append-only history; the flush target for the offline queue |
| `sos_events` | Raised alarms, with `resolved_at` |
| `sos_acknowledgements` | Who has seen an SOS. Junction table, not an array |
| `messages` | Chat, including `'system'` messages written only by the SOS trigger |
| `watch_links` | Friends-and-family read-only codes, with `revoked_at` |
| `map_markers` | Hazard / water / camp / viewpoint pins |
| `push_tokens` | Expo push token per user, for the `notify-sos` function |
| `join_attempts` | Rate-limiter ledger. No client ever touches it |

Changes from the original draft, and why:

- **`sos_acknowledgements` table replaces `acknowledged_by uuid[]`.** An array column is
  a read-modify-write race — two people acknowledging within the same second lose one
  ack — and under RLS any member could rewrite the whole array, including deleting
  someone else's. Insert-only junction table fixes both.
- **`pressure_hpa` added.** See section 6. Free to add now, a migration later.
- **`is_sharing` / `left_at` added.** There was no way to pause sharing without leaving
  the party, and no way to leave without orphaning a `current_positions` row.
- **`recorded_at` is the device clock at fix time,** and is `not null` — a queued ping
  flushed an hour late must not claim to be current.
- **`revoked_at` on `watch_links`,** so the Profile toggle is immediate rather than
  waiting for expiry.

### RLS — read this before writing a single policy

Enable RLS on every table. The policy shape is "a user may act where they have a
matching row in `memberships` for that `party_id`" — but implementing that naively
breaks in two specific ways:

**1. Infinite recursion.** A policy *on* `memberships` that queries `memberships`
recurses; Postgres raises `infinite recursion detected in policy for relation
"memberships"`. The fix is a `security definer` helper — `is_party_member(party_id)` —
whose inner query bypasses RLS and breaks the cycle. Every table's policies call it,
including `memberships`' own. (`is_party_owner` and `is_member_sharing` follow the same
shape.)

**2. Joining is a chicken-and-egg.** To insert your membership row you'd have to
already be a member. So there is **no self-insert policy on `memberships`.** Creating
goes through `create_party()`, joining through `join_party()`, both `security definer`.

`join_party()` returns a status object rather than raising: raising would abort the
transaction and roll back the `join_attempts` row the rate limiter depends on. Statuses
are `joined` / `invalid_or_expired_code` / `rate_limited` / `not_authenticated`.

Other policy notes:

- `current_positions`: select where `is_party_member(party_id)`; insert/update only
  where `user_id = auth.uid()`. Filter out rows whose member has `is_sharing = false`
  in the read path.
- `sos_events`: insert allowed for any member; `sos_acknowledgements` insert allowed
  for any member of the same party, and only with `user_id = auth.uid()`.
- `messages`: type `'system'` should not be insertable by clients — those come from a
  trigger (below).

### Invite codes are the real attack surface

The original draft hardened the read-only watch link and left the invite code as a
plain unique text column. That's backwards: a leaked or guessed `invite_code` grants
*full party membership* — everyone's live position, chat write access, and the ability
to fire a fake SOS. That is strictly worse than what a watch link exposes.

- Generate codes with real entropy. If a human has to read one aloud, use a
  Crockford-base32 alphabet and **at least 8 characters**, and set a short
  `parties.expires_at` by default.
- Rate-limit `join_party` per user and per code. Anonymous sign-in makes accounts free,
  so per-IP limiting at the Edge Function layer matters too.
- The party owner sees joins in the Alerts/party settings view and can remove a member.

### Watch mode access control

`watch_links` must **not** be readable via a generic "does this code match" RLS policy —
that lets an anon client brute-force codes against the table. Watch mode goes behind the
`get-party-watch-data` Edge Function: it takes a code, verifies it server-side
(including `expires_at` and `revoked_at`), and returns only `current_positions` and
latest SOS status for that party. The web viewer never holds a Supabase client with
table access. Watch codes should be ≥128 bits of entropy since nobody reads them aloud —
they arrive as a link. Rate-limit the function.

### Data retention

Continuous location traces on UK users. Decide these now, not after launch:

- `location_pings` TTL — default to 30 days, deleted by a scheduled job (pg_cron).
- A working "delete my data" path in Profile that removes memberships, positions, pings
  and messages for that user.
- `parties.expires_at` must actually be enforced by a cleanup job, not just stored.

---

## 4. Realtime and SOS delivery

Realtime is the **in-app freshness** mechanism. It is **not** a delivery guarantee for
anything that matters. This distinction is what the original draft got wrong.

Subscriptions (all filtered by `party_id`):

- `current_positions` — the main live feed for map and buddy list.
- `messages` — chat.
- `map_markers` — hazard/water/camp pins appear live for the whole party.
- `sos_events` — in-app alert banner and Alerts tab update.

### SOS must not depend on a websocket

A Realtime subscription only exists while the app is running. The buddy who needs to
see an SOS has their phone in a pocket, screen off, app backgrounded or killed — the
subscription is dead. Two server-side mechanisms replace the client-side approach:

**1. The system chat message comes from a Postgres trigger,** not from clients. If every
subscribed client posts it, a five-person party gets five identical messages — and if
every app happens to be backgrounded, which is the normal case for an SOS, nobody posts
it at all. The `sos_posts_system_message` trigger on `sos_events` handles it, and
`messages.type = 'system'` is not insertable by clients.

**2. Push comes from the server.** A Supabase database webhook on `sos_events` insert
calls the `notify-sos` Edge Function, which looks up every party member's row in
`push_tokens` and sends via the Expo Push API. Watch-link holders with
`notify_on_sos = true` are notified through the same function.

Use a high-priority / critical notification channel on Android and set the iOS
interruption level appropriately, so an SOS isn't silenced by Do Not Disturb.

### Location writes

The client upserts its own `current_positions` row on every ping (adaptive interval,
section 6) **and** inserts into `location_pings`. Writes go through the offline queue.

Note on scale: Realtime Postgres Changes re-checks RLS per subscriber per message and
doesn't scale indefinitely. For MVP party sizes (a handful of people) it's fine. If
parties get large, move the position feed to Broadcast-from-database triggers.

---

## 5. Screens

- **Onboarding** (`app/onboarding/index.tsx`) — "Start a trip" and "Join with code". QR
  and link joins are the same code flow, not a separate system.
- **Map** (`app/(tabs)/map.tsx`) — `PartyMap`: pins for every member including self,
  heading arrows on all pins, staleness fade/badge past ~2 minutes, offline region
  download indicator, nearby-buddy-count banner, marker layer for
  hazard/water/camp/viewpoint with a quick-add button.
- **Buddies** (`app/(tabs)/buddies.tsx`) — list sorted by distance; each row shows
  distance, bearing, altitude difference, battery, and last-update age.
- **Buddy detail** (`app/buddy/[id].tsx`) — `CompassCard`: direction, distance, altitude
  difference, last-updated status.
- **Chat** (`app/(tabs)/chat.tsx`) — `ChatThread` plus `PresetMessageBar`, free text
  alongside.
- **Alerts** (`app/(tabs)/alerts.tsx`) — `SOSButton` (press-and-hold), no-movement
  check-in settings, emergency call shortcut, log of past SOS events with who has
  acknowledged.
- **Profile** (`app/(tabs)/profile.tsx`) — display name, pause-sharing toggle
  (`is_sharing`), device settings, background permission status, watch-link generation
  with its separate SOS-notification opt-in, and delete-my-data.
- **Watch viewer** (`web-watch/`) — code entry or direct link, position and status only.

**Emergency call shortcut:** prefer `112` — it works across the UK and the EU. Make the
button copy clear that it dials the phone's dialler; the app does not place the call or
transmit anything to emergency services.

---

## 6. Location, altitude and offline behaviour

### Offline write queue (`lib/queue.ts`)

This is a hiking app. No signal is the normal case, not the edge case. A bare
`upsert` on every ping silently discards data exactly when the user is furthest from
help.

- Every position write goes into a local durable queue (SQLite or MMKV) first, stamped
  with the device clock as `recorded_at`.
- A flush worker drains the queue on reconnect: the newest entry upserts
  `current_positions`, and the full backlog inserts into `location_pings`.
- The queue is bounded (drop oldest beyond a cap) and survives app restart.
- The map shows the user their own sync state — "12 positions waiting to send" is
  reassuring; silence is not.

### Adaptive ping interval

Shorter when moving fast or when the nearest buddy is far; longer when stationary or
the party is clustered. Start with a simple speed/distance rule and tune from real
testing rather than guessing thresholds upfront. Back off further on low battery.

### Altitude (`lib/altitude.ts`)

A barometer measures **pressure**, not altitude. Converting to absolute altitude needs a
sea-level reference you don't have without a weather API call.

But the number users actually want — *altitude difference to a buddy* — falls straight
out of the pressure difference, with no reference needed, as long as both people are in
the same air mass (two people on the same hill are):

```
h_other − h_self  ≈  (p_self − p_other) × 8.3 metres per hPa    (near sea level)
```

Mind the direction. Pressure *falls* as you climb, so whoever is higher reports the
*lower* pressure and the expression comes out positive. Writing it the other way round
inverts every reading in the app, and the mistake stays invisible until someone walks
uphill and the arrow points down. `altitudeDelta()` in `lib/altitude.ts` is the
reference implementation and `lib/altitude.test.ts` pins the sign.

The 8.3 figure is a linearisation of the hypsometric relation and drifts with height —
roughly 8.3 m/hPa at sea level against about 10.5 m/hPa at 3000 m. Over the few hundred
metres separating members of a walking party that is well inside sensor noise.

So: store `pressure_hpa` whenever a barometer is present, and prefer a
pressure-differential calculation for buddy-to-buddy altitude difference. Fall back to
GPS altitude when either device lacks a barometer, and use `altitude_source` to render
GPS-derived figures rounded and visibly lower-confidence.

`expo-sensors` Barometer is available on iOS; Android support is inconsistent, so probe
at runtime rather than assuming by platform.

### Bearing and distance (`lib/bearing.ts`)

Haversine plus initial-bearing formula. No dependency needed.

---

## 7. Phased build plan

Each phase is a working, testable build.

**Phase 0 — Background location spike.** *Closed provisionally — walk deferred.*
Decision recorded in `DECISION.md`: proceed with `expo-location` +
`expo-task-manager`. Walk protocol preserved in `docs/background-location-test.md`
for the Phase 3 real-app re-test. Spike directory removed.

**Phase 1 — Party and map skeleton.** *Backend done. App shell built against fixture
data; Supabase and Mapbox not yet wired in.*
Create/join party (via the `create_party` / `join_party` RPCs), foreground location
sharing, `current_positions` wired to Realtime, map with pins — heading arrows and
staleness badges included from the start, not bolted on later. Offline queue and Sentry
land here too; both are much harder to retrofit.

The database half is built and tested: `supabase/schema.sql`, `supabase/cron.sql`, and
a 23-check RLS suite in `supabase/tests/`.

The app shell is built and runs on fixture data — all five tabs, buddy detail,
onboarding, press-and-hold SOS, pause-sharing, and a simulated offline queue. `lib/`
holds the real bearing and altitude maths; `lib/store.ts` is the seam the Supabase
client replaces, and the hooks read from it and nothing else so the screens shouldn't
change. The map uses Mapbox outdoor tiles when `EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN` is set
(`@rnmapbox/maps` on native, `mapbox-gl` on web); otherwise the relative-position
SVG stand-in. Pins still come from fixture data.

What remains for Phase 1 after this pass: apply schema to a live Supabase project,
set `EXPO_PUBLIC_SUPABASE_*`, deploy `notify-sos` + webhook, and a Sentry DSN.
`get-party-watch-data` is deferred to Phase 5 (see `supabase/functions/`).

**Phase 2 — Buddy detail and distance list.** *UI + maths done; live sensors wired.*
Buddies tab, compass/distance/altitude detail screen, barometer-vs-GPS altitude logic
including the pressure-differential path. `lib/barometer.ts` + `expo-battery` feed
foreground fixes; Profile reports real barometer availability. Web live parties seed
synthetic pressure so the differential path is demoable without hardware.

**Phase 3 — SOS and background location.** *In-app path wired; walk re-test deferred.*
Manual SOS (press-and-hold), acknowledgements + resolve against Supabase, Call 112,
Realtime on `sos_events` / `sos_acknowledgements`, `notify-sos` webhook, push channel
`sos`, adaptive intervals, and `expo-task-manager` background location (needs a native
rebuild). Run `docs/background-location-test.md` on real devices before calling
background tracking done.

**Phase 4 — Chat.** *Live send + Realtime wired.*
Chat tab, presets plus free text. System messages arrive from the SOS trigger via
Realtime on `messages`.

**Phase 5 — Friends & family watch mode.** *Wired.*
`watch_links` create/revoke + notify toggle in Profile, `get-party-watch-data`
Edge Function, and `web-watch/` Vite viewer (plain fetch, poll). Set
`EXPO_PUBLIC_WATCH_BASE_URL` and `web-watch` `VITE_SUPABASE_URL`.

**Phase 6 — Offline maps and no-movement check-in.** *Wired.*
Map chip downloads a Mapbox offline pack around the party (native only; web shows
online-only). Alerts tab has no-movement check-in toggle + timeout; stillness opens
an “Are you OK?” prompt, local notification, and auto-escalates to a `no_movement`
SOS if ignored. Needs a native rebuild for offline packs on device.

**Phase 7 — Map markers.** *Wired.*
`map_markers` fetch + Realtime, quick-add FAB on the map, optional note (hide from
party via private notes), category icon or photo pin (Storage `marker-images`),
tap to remove (author or owner). Pins sync across the live party.

**Phase 8 (later, not MVP).**
Garmin inReach / satellite SOS, Bluetooth mesh fallback (`off_grid_relay` SOS type is
reserved for this), subscription billing, **GPX upload** (import a planned route or past
track as a map overlay / breadcrumb source).

---

## 8. Background location test criteria

This is the one part of the app where "works on my phone" isn't evidence. Phase 0
walk was deferred (`DECISION.md`); run this suite in Phase 3 against the real app.
Full walk script: `docs/background-location-test.md`.

- **Survives screen lock**, on both a recent and an older device per OS.
- **Recovers after force-quit** — note the corrected wording. On iOS, when the *user*
  force-quits, the OS will not relaunch the app for standard location updates. Only
  significant-location-change or region monitoring relaunches it, and `expo-location`'s
  background task does not use those. Transistorsoft does register for significant
  change and can partially recover, but no library gives continuous tracking after an
  iOS force-quit. So the pass criterion is *"resumes within a few minutes or on
  significant movement"*, not *"keeps tracking"*. Written the original way, this test
  fails for every library on the market.
- **Survives Android OEM battery management** — test on a Samsung or Xiaomi device
  specifically, not just a Pixel. This is where `expo-location` most often fails.
- **Battery drain is acceptable over a multi-hour walk.** Calibrate the target before
  judging: continuous high-accuracy GPS plus network writes realistically costs
  **5–10%/hour**. The 1–2%/hour figure is a low-accuracy, long-interval number and is
  what the *adaptive interval* should deliver when the party is stationary or clustered
  — it is not a continuous-tracking benchmark. Don't fail the library for 4%/hour.
- **Nothing is silently dropped offline.** Walk out of signal, keep moving, come back
  into signal: the full track must arrive via the queue flush, with correct
  `recorded_at` timestamps rather than bunched at the reconnect moment.

---

## 9. Environment and setup

- `npx create-expo-app` with the dev client template, then `npx expo prebuild` once
  native modules are added.
- Supabase project: run `supabase/schema.sql` as the initial migration; enable RLS on
  every table per section 3; enable the Realtime publication for `current_positions`,
  `messages`, `map_markers` and `sos_events`; create the database webhook on
  `sos_events` → `notify-sos`.
- Environment variables — Supabase URL and anon key, Mapbox access token, Sentry DSN —
  loaded via `app.config.ts` and EAS secrets for CI. Never committed. The Supabase
  service role key exists only inside Edge Functions and never reaches the app or the
  web viewer.
- EAS Build for dev client and production builds. Expo Go can't load these native
  modules.
- Android push needs an FCM v1 service account key uploaded to EAS.
