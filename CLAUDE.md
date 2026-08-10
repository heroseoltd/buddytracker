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
| Background location | `react-native-background-geolocation` (Transistorsoft) — assume this is needed | Commercial licence, **budget for it**. See Phase 0: `expo-location` alone is unlikely to meet the reliability bar. Start on `expo-location` + `expo-task-manager` only if Phase 0 proves it sufficient |
| Push notifications | Expo Notifications (wraps FCM/APNs) | Android needs an FCM v1 service account key configured in EAS |
| Crash/error reporting | Sentry (`@sentry/react-native`), from Phase 1 | Not optional for an app people take up a hill |
| Watch mode viewer | Static web page (Vite + plain fetch), hosted separately (Vercel/Netlify) | Friends and family shouldn't install anything. Note: it calls one Edge Function, it does **not** get a Supabase client |
| Auth | Supabase Auth, anonymous sign-in on join, optional email upgrade later | No account required to join a party, while still giving each device a stable user id for Realtime and RLS |

### Native build decision

`npx expo prebuild` generates `ios/` and `android/`. **Decide before Phase 1 whether
these are committed.** Default: do *not* commit them (Continuous Native Generation),
express all native config through `app.config.ts` plugins. Changing this later is
painful. If Transistorsoft's setup forces manual native edits, switch to bare and
commit — but make that call once, deliberately.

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

```sql
create table parties (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  invite_code text unique not null,
  created_by uuid references auth.users(id),
  created_at timestamptz default now(),
  expires_at timestamptz
);

create table memberships (
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  display_name text not null,
  role text default 'member',              -- 'owner' | 'member'
  is_sharing boolean not null default true,-- user can go dark without leaving
  joined_at timestamptz default now(),
  left_at timestamptz,
  primary key (party_id, user_id)
);

create table current_positions (
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  lat double precision not null,
  lng double precision not null,
  altitude double precision,
  altitude_source text,                    -- 'barometer' | 'gps'
  pressure_hpa double precision,           -- raw barometer reading; see section 6
  accuracy double precision,
  heading double precision,
  speed double precision,
  battery_level real,                      -- 0.0 to 1.0
  updated_at timestamptz default now(),
  primary key (party_id, user_id)
);

create table location_pings (              -- append-only history; offline-queue flush target
  id bigint generated always as identity primary key,
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  lat double precision not null,
  lng double precision not null,
  altitude double precision,
  altitude_source text,
  pressure_hpa double precision,
  recorded_at timestamptz not null         -- device clock at fix time, NOT insert time
);
create index location_pings_party_time on location_pings (party_id, recorded_at desc);

create table sos_events (
  id uuid primary key default gen_random_uuid(),
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  type text not null,                      -- 'manual' | 'no_movement' | 'off_grid_relay'
  lat double precision,
  lng double precision,
  resolved_at timestamptz,
  created_at timestamptz default now()
);

create table sos_acknowledgements (        -- replaces the acknowledged_by uuid[] array
  sos_event_id uuid references sos_events(id) on delete cascade,
  user_id uuid references auth.users(id),
  acked_at timestamptz default now(),
  primary key (sos_event_id, user_id)
);

create table messages (
  id bigint generated always as identity primary key,
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  text text not null,
  type text default 'free_text',           -- 'free_text' | 'preset' | 'system'
  created_at timestamptz default now()
);

create table watch_links (
  id uuid primary key default gen_random_uuid(),
  party_id uuid references parties(id) on delete cascade,
  code text unique not null,
  notify_on_sos boolean default false,
  created_at timestamptz default now(),
  expires_at timestamptz,
  revoked_at timestamptz                   -- toggling "share progress" off must be instant
);

create table map_markers (
  id uuid primary key default gen_random_uuid(),
  party_id uuid references parties(id) on delete cascade,
  user_id uuid references auth.users(id),
  type text not null,                      -- 'hazard' | 'water' | 'camp' | 'viewpoint'
  note text,
  lat double precision not null,
  lng double precision not null,
  created_at timestamptz default now()
);

create table push_tokens (
  user_id uuid references auth.users(id) primary key,
  expo_push_token text not null,
  updated_at timestamptz default now()
);
```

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
"memberships"`. Use a `security definer` helper, which bypasses RLS on its inner query:

```sql
create or replace function public.is_party_member(p_party_id uuid)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select exists (
    select 1 from memberships
    where party_id = p_party_id
      and user_id = auth.uid()
      and left_at is null
  );
$$;
```

Every table's policies call `public.is_party_member(party_id)` — including
`memberships`' own.

**2. Joining is a chicken-and-egg.** To insert your membership row you'd have to
already be a member. So there is **no self-insert policy on `memberships`.** All joins
go through a `security definer` RPC:

```sql
create or replace function public.join_party(p_invite_code text, p_display_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_party_id uuid;
begin
  if auth.uid() is null then
    raise exception 'not_authenticated';
  end if;

  select id into v_party_id
  from parties
  where invite_code = upper(p_invite_code)
    and (expires_at is null or expires_at > now());

  if v_party_id is null then
    raise exception 'invalid_or_expired_code';
  end if;

  insert into memberships (party_id, user_id, display_name)
  values (v_party_id, auth.uid(), p_display_name)
  on conflict (party_id, user_id)
    do update set display_name = excluded.display_name, left_at = null;

  return v_party_id;
end;
$$;
```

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
subscribed client posts it, a five-person party gets five identical messages.

```sql
create or replace function public.sos_system_message()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  select display_name into v_name
  from memberships
  where party_id = new.party_id and user_id = new.user_id;

  insert into messages (party_id, user_id, text, type)
  values (new.party_id, new.user_id,
          coalesce(v_name, 'Someone') || ' triggered an SOS', 'system');
  return new;
end;
$$;

create trigger sos_posts_system_message
  after insert on sos_events
  for each row execute function public.sos_system_message();
```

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
Δh ≈ (p_a − p_b) × 8.3 metres per hPa      (near sea level)
```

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

**Phase 0 — Background location spike (do this first).** *Instrument built; walk test
outstanding.*
A throwaway app that does nothing but log background location fixes to local storage.
Take it on one real walk per OS. This is the highest-risk unknown in the project, the
fallback costs money and changes the native build setup, and every later phase sits on
top of it. Decide `expo-location` vs Transistorsoft here, before writing product code.
See section 8 for what counts as passing.

Lives in `spike-background-location/` — see its `TEST-PROTOCOL.md` for the build
profile, device matrix, walk script and decision rule. Record the outcome in
`DECISION.md` at the repo root, update the background-location row in section 1 to
state the decision rather than the assumption, then delete the spike directory.

**Phase 1 — Party and map skeleton.**
Create/join party (via the `join_party` RPC), foreground location sharing,
`current_positions` wired to Realtime, map with pins — heading arrows and staleness
badges included from the start, not bolted on later. Offline queue and Sentry land here
too; both are much harder to retrofit.

**Phase 2 — Buddy detail and distance list.**
Buddies tab, compass/distance/altitude detail screen, barometer-vs-GPS altitude logic
including the pressure-differential path.

**Phase 3 — SOS and background location.**
Manual SOS (press-and-hold), acknowledgements, emergency-call shortcut, the
`sos_posts_system_message` trigger, the `notify-sos` Edge Function and push token
registration, background location integration with the adaptive interval. Run the full
section 8 test suite here against the real app.

**Phase 4 — Chat.**
Chat tab, presets plus free text. System messages already arrive from the Phase 3
trigger.

**Phase 5 — Friends & family watch mode.**
`watch_links`, `get-party-watch-data` Edge Function, the `web-watch/` viewer, and the
two opt-in toggles (share progress, notify on SOS) with working revocation.

**Phase 6 — Offline maps and no-movement check-in.**
Mapbox offline region download, no-movement check-in timer and alert.

**Phase 7 — Map markers.**
`map_markers`, quick-add UI, category icons.

**Phase 8 (later, not MVP).**
Garmin inReach / satellite SOS, Bluetooth mesh fallback (`off_grid_relay` SOS type is
reserved for this), subscription billing.

---

## 8. Background location test criteria

This is the one part of the app where "works on my phone" isn't evidence. Run in
Phase 0 for the go/no-go, and again in Phase 3 against the real app.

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
