# Buddy Tracker

Keeps a group aware of each other's position, altitude and status while they're
outdoors, and lets them raise an alarm.

**Not a safety-critical device.** It does not contact the emergency services, and
it is not a substitute for a PLB or a satellite messenger. See `CLAUDE.md` for the
full build spec.

## Running the demo

The app runs on fixture data — no Supabase project yet. Positions are the scripted
Scafell Pike party; the map can use real Mapbox outdoor tiles when a token is set.

```bash
npm install
cp .env.example .env   # then paste a public Mapbox token (pk.*)
npm run web            # fastest look — Mapbox GL JS in the browser
```

Without a token the Map tab falls back to the relative-position SVG view (bearings
and distances still real). With a token you get outdoor tiles, party pins, heading
arrows and hazard/water/camp markers over the Brown Tongue ascent.

Native devices need a **dev client** build (`@rnmapbox/maps` does not run in Expo
Go). After setting the token:

```bash
# Optional: Mapbox secret token with DOWNLOADS:READ for native SDK download
# export RNMAPBOX_MAPS_DOWNLOAD_TOKEN=sk....
npx expo prebuild
npx expo run:android   # or run:ios
```

A party of five walks the Brown Tongue ascent of Scafell Pike on a timer.
Positions, distances, altitude differences and staleness all update live. One
member has no barometer, so altitude falls back to GPS and is rendered at lower
confidence; another has stopped reporting, so she fades and picks up an age badge.

Things worth trying:

- **Alerts** → hold SOS for two seconds. Acknowledgements arrive over the next
  few seconds, and a system message appears in Chat.
- **Map** → *Simulate signal loss*. The queue depth climbs; restoring signal
  flushes it.
- **Profile** → *Share my position* off. You vanish from the party's map but can
  still see them.

## What's real and what isn't

## What's real and what isn't

| Real | Placeholder |
|---|---|
| Distance, bearing, compass (`lib/bearing.ts`) | Party peers still on the scripted Scafell route until Realtime peers exist |
| Offline queue (`lib/queue.ts`) — survives restart | Flush goes to mock handlers until Supabase keys are set |
| Mapbox tiles + trails + marker FAB | Without token: relative SVG map |
| Supabase client + create/join RPCs (when keys set) | Without keys: fixture party / invite code |
| Foreground `expo-location` on native | Web keeps simulated self position |
| `notify-sos` Edge Function scaffold | Needs deploy + DB webhook + push tokens |
| Schema + RLS (`supabase/`) | Watch-data function deferred to Phase 5 |

`lib/store.ts` is the seam. The hooks in `hooks/` read from it and nothing else,
so swapping it for a Supabase-backed implementation should not touch a screen.

## Tests

```bash
npm run typecheck
npm test               # bearing and altitude, against known coordinates
npm run test:db        # applies supabase/schema.sql to a throwaway Postgres, runs 23 RLS checks
```

## Layout

```
app/            Expo Router — five tabs, onboarding, buddy detail
components/     PartyMap, CompassCard, SOSButton, ChatThread, PresetMessageBar, BuddyRow
hooks/          useParty, usePartyPositions, useSOS, useChat
lib/            bearing, altitude, store, mockData, mapbox, theme, format
supabase/       schema.sql, cron.sql, RLS test suite
types/          row shapes, mirroring the schema
docs/           Background-location walk protocol (Phase 3 re-test)
DECISION.md     Provisional `expo-location` choice (walk deferred)
```
