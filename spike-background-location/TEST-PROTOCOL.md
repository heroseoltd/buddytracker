# Phase 0 — background location walk test

The go/no-go for `expo-location` vs Transistorsoft. Nothing else in the project
should be built until this is answered, because the answer changes the native
build setup and costs money if it goes the wrong way.

This app does one thing: log every background location fix to a local SQLite
database, and tell you where the gaps were. There is no backend, no map, no
account. It is throwaway — delete the directory once the decision is recorded in
`DECISION.md`.

---

## Build

The walk test **must** run on a release build (`walk-test` profile). A dev-client
build with Metro attached keeps a websocket open, runs unminified JS through the
dev bundler, and drains battery at a rate that has nothing to do with the
product. Battery numbers from a dev build are not evidence.

```bash
cd spike-background-location
npm install

# One device per OS. Requires an Expo account and, for iOS, an Apple Developer
# account for ad-hoc internal distribution.
npx eas build --profile walk-test --platform android
npx eas build --profile walk-test --platform ios
```

Install the resulting build on real hardware. **Simulators and emulators are
worthless here** — they don't model the OS power manager, which is the entire
subject of the test.

### Devices needed

| Slot | Why |
|---|---|
| Recent iPhone | Baseline iOS behaviour |
| Older iPhone (4+ years, degraded battery) | iOS is more aggressive about suspending apps under battery pressure |
| Pixel or other stock Android | Baseline AOSP behaviour |
| **Samsung or Xiaomi** | Not optional. OEM battery managers are where `expo-location` most often dies, and a Pixel will not show you this |

## Before each walk

1. Charge to 100%, unplug. Charging mid-test invalidates the battery figure and
   the app will tell you so.
2. Grant **Always / Allow all the time** location. iOS usually grants "While
   Using" first and only offers Always on a later prompt — check Settings
   directly rather than trusting the in-app dialog.
3. Tap **Reset log**.
4. Tap **Start tracking**, confirm the status pill reads TRACKING.
5. Note the starting battery percentage on paper. Don't rely on memory.

## The walk

Aim for **90 minutes minimum**, moving continuously outdoors. A test on a desk
proves nothing: a stationary device gets different treatment from both OSes, and
`distanceInterval` means a stationary phone legitimately produces no fixes at
all.

Tap the matching marker button in the app at each step, then do the thing:

| Minute | Marker to tap | What to do |
|---|---|---|
| 0 | — | Start tracking, put phone in pocket, screen off |
| 0–20 | `screen locked` | Walk. Do not touch the phone |
| 20 | `app reopened` | Check the dashboard, then lock again |
| 20–40 | `screen locked` | Walk with the phone in a **trouser pocket**, not in your hand. Body proximity affects GPS |
| 40 | `app swiped away` | Swipe the app out of the recents/app switcher, then pocket the phone again |
| 40–70 | — | Keep walking. **This is the critical window** — see below |
| 70 | `entered low signal` | If you can reach a valley or dead spot, do it |
| 70–85 | `back in signal` | Return to coverage |
| 85 | — | Reopen the app, note the battery percentage, **Export log** |

Repeat once per device. On the Samsung/Xiaomi device, run it **twice**: once with
battery optimisation on (the real-world default, and the app warns you when it's
on) and once with it off. The delta between those two runs is the number that
tells you how much of the problem is OEM policy rather than the library.

### The 40–70 minute window

This is the one that decides the phase. After a user-initiated force-quit:

- **Android** with `killServiceOnDestroy: false` *should* keep the foreground
  service alive. If fixes stop dead at the swipe, `expo-location` has failed the
  headline requirement.
- **iOS** will not relaunch the app for standard location updates, full stop.
  What you are looking for is whether it *ever* comes back — via significant
  location change — and how long that took. Expect either silence or a long gap
  followed by a resumption with **Runtime restarts** incrementing.

An iOS run that shows zero fixes after the swipe is the expected result, not a
bug in the spike. Record it and move on; it is what section 8 of `CLAUDE.md`
already predicts.

## Reading the result

The dashboard's headline is **longest gap between fixes**. Everything else is
supporting detail.

- **Runtime restarts > 0** means the OS killed the app and later revived it. A
  gap that ends with a restart is a *recovery*, which is a materially different
  outcome from a gap that never ends.
- **Max delivery lag** is OS batching — the positions existed, they were just
  held back. Distinct from a gap, and much less serious: a queue flush fixes it,
  a gap loses data permanently.
- **Fixes while backgrounded** should be the large majority. If nearly all fixes
  are `active`, tracking is only working while you're looking at it, which is
  the failure mode this whole exercise exists to catch.

Export from every run and keep the JSON. Each export embeds the tracking config
and device details, so results stay attributable.

---

## Pass / fail

Judge **screen-locked, backgrounded** behaviour — not force-quit, which is scored
separately and leniently.

| Criterion | Pass | Notes |
|---|---|---|
| Max gap, screen locked, app backgrounded | **< 5 min** on every device | This is the bar. Buddy positions that are 15 minutes stale don't answer "where is Jamie right now" |
| Max gap, after force-quit (Android) | < 5 min | With `killServiceOnDestroy: false` the foreground service should survive |
| Max gap, after force-quit (iOS) | Resumes at all, within ~15 min or on significant movement | Continuous tracking after an iOS force-quit is not achievable by any library. Do not fail `expo-location` for this |
| Samsung/Xiaomi, battery optimisation ON | Max gap < 5 min | The single most likely place to fail |
| Battery drain | **< 10%/hr**, and ideally trending toward 5% | Calibrate expectations: continuous high-accuracy GPS realistically costs 5–10%/hr. The 1–2%/hr figure in the product spec is what the *adaptive interval* should deliver when the party is stationary — it is not a continuous-tracking benchmark. **Do not fail the library at 4%/hr** |
| Median accuracy | < 30m | Sanity check that `Accuracy.High` is behaving |

### Decision rule

- **All devices pass** → build Phase 1 on `expo-location`. Note the observed
  cadence per platform, since iOS and Android will differ.
- **Only the Samsung/Xiaomi run fails, and only with optimisation on** →
  borderline. `expo-location` plus an in-app "exclude from battery optimisation"
  prompt may be enough. Worth one more walk before spending money.
- **Any stock device fails the screen-locked criterion** → adopt Transistorsoft.
  That is the outcome the product spec already treats as most likely; take it
  without a second round of tuning, because tuning `expo-location` past this
  point is how weeks disappear.

### Not tested here, on purpose

Offline queueing. The spike writes to local SQLite and never touches a network,
so it cannot fail the "nothing dropped offline" criterion — it has no upload path
to drop anything from. That criterion belongs to Phase 1, once `lib/queue.ts`
exists. The `entered low signal` / `back in signal` markers are recorded only so
you can check whether *GPS acquisition itself* degrades in a valley, which is a
separate question from sync.

## Recording the outcome

Write `DECISION.md` at the repo root with: the chosen library, one sentence of
reasoning, the device matrix with max-gap and battery figures, and links to the
exported JSON files. Then update the background-location row in `CLAUDE.md`
section 1 to state the decision rather than the assumption, and delete this
directory.
