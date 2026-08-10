# Background location spike (Phase 0)

Throwaway instrument for the Buddy Tracker Phase 0 go/no-go: **does
`expo-location` + `expo-task-manager` track reliably enough in the background, or
do we need the Transistorsoft licence?**

It logs every background location fix to local SQLite and reports where the gaps
were. No backend, no map, no account.

**Read [`TEST-PROTOCOL.md`](./TEST-PROTOCOL.md) before building.** The build
profile and the walk itself both matter more than the code here.

```bash
npm install
npx eas build --profile walk-test --platform android   # release build — required
```

## How it works

| File | Role |
|---|---|
| `index.ts` | Imports `src/tracking` **before** registering the root component, so `defineTask` lands in global scope. Load-bearing — see the comment in the file |
| `src/config.ts` | The configuration under test. Every export embeds it verbatim |
| `src/tracking.ts` | Task definition, start/stop, permission flow |
| `src/db.ts` | SQLite log. `SESSION_ID` regenerates per JS runtime, which is how runtime restarts are detected |
| `src/analysis.ts` | Gap detection, delivery lag, battery drain |
| `src/export.ts` | JSON export via the share sheet — the actual deliverable of a walk |
| `App.tsx` | Live dashboard so the tester can tell mid-walk whether the run is worth finishing |

## Two things that are easy to get wrong

**Battery figures from a dev-client build are meaningless.** Metro's websocket
and unminified JS dominate the measurement. Use the `walk-test` profile.

**Simulators prove nothing.** The subject of the test is the OS power manager,
which simulators do not model. Real hardware, in a pocket, outdoors.

## Lifecycle

Delete this directory once `DECISION.md` exists at the repo root and the
background-location row in `CLAUDE.md` section 1 states the decision rather than
the assumption.
