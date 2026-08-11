# Buddy Tracker

Keeps a group aware of each other's position, altitude and status while they're
outdoors, and lets them raise an alarm.

**Not a safety-critical device.** It does not contact the emergency services, and
it is not a substitute for a PLB or a satellite messenger. See `CLAUDE.md` for the
full build spec.

## Running the demo

The app currently runs entirely on fixture data — no Supabase project, no Mapbox
token, no accounts.

```bash
npm install
npm run web            # fastest look, runs in a browser
npm run ios            # or android, needs a dev client build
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

| Real | Placeholder |
|---|---|
| Distance, bearing, compass points (`lib/bearing.ts`) | The map backdrop — a relative-position view, no tiles |
| Barometric and GPS altitude difference (`lib/altitude.ts`) | Positions come from a scripted route, not a GPS |
| Staleness, sharing, sort order, one-system-message-per-SOS | Nothing is persisted or sent anywhere |
| The whole Postgres schema and its RLS (`supabase/`) | The app does not talk to it yet |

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
lib/            bearing, altitude, store, mockData, theme, format
supabase/       schema.sql, cron.sql, RLS test suite
types/          row shapes, mirroring the schema
spike-background-location/   throwaway Phase 0 instrument — see its TEST-PROTOCOL.md
```
