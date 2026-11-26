# Background location walk test

Moved here from the Phase 0 spike so the protocol survives after
`spike-background-location/` is deleted. Use this in **Phase 3** against the
real app (and earlier if you choose to re-open the go/no-go).

The go/no-go for `expo-location` vs Transistorsoft. A throwaway instrument lived
in `spike-background-location/`; product code should now carry the same markers
and export path, or you can restore the spike from git history for an isolated
re-test.

---

## Build

The walk test **must** run on a release build. A dev-client build with Metro
attached keeps a websocket open, runs unminified JS through the dev bundler, and
drains battery at a rate that has nothing to do with the product. Battery
numbers from a dev build are not evidence.

Install on real hardware. **Simulators and emulators are worthless here** — they
don't model the OS power manager, which is the entire subject of the test.

### Devices needed

| Slot | Why |
|---|---|
| Recent iPhone | Baseline iOS behaviour |
| Older iPhone (4+ years, degraded battery) | iOS is more aggressive about suspending apps under battery pressure |
| Pixel or other stock Android | Baseline AOSP behaviour |
| **Samsung or Xiaomi** | Not optional. OEM battery managers are where `expo-location` most often dies, and a Pixel will not show you this |

## Before each walk

1. Charge to 100%, unplug. Charging mid-test invalidates the battery figure.
2. Grant **Always / Allow all the time** location. iOS usually grants "While
   Using" first and only offers Always on a later prompt — check Settings
   directly rather than trusting the in-app dialog.
3. Reset the location log / queue markers for a clean run.
4. Start tracking, confirm status reads TRACKING.
5. Note the starting battery percentage on paper.

## The walk

Aim for **90 minutes minimum**, moving continuously outdoors. A test on a desk
proves nothing: a stationary device gets different treatment from both OSes, and
`distanceInterval` means a stationary phone legitimately produces no fixes at
all.

| Minute | Marker | What to do |
|---|---|---|
| 0 | — | Start tracking, put phone in pocket, screen off |
| 0–20 | `screen locked` | Walk. Do not touch the phone |
| 20 | `app reopened` | Check the dashboard, then lock again |
| 20–40 | `screen locked` | Walk with the phone in a **trouser pocket**, not in your hand |
| 40 | `app swiped away` | Swipe the app out of the recents/app switcher, then pocket again |
| 40–70 | — | Keep walking. **This is the critical window** |
| 70 | `entered low signal` | If you can reach a valley or dead spot, do it |
| 70–85 | `back in signal` | Return to coverage |
| 85 | — | Reopen the app, note battery, export the log |

Repeat once per device. On Samsung/Xiaomi, run **twice**: once with battery
optimisation on (default) and once with it off.

### The 40–70 minute window

After a user-initiated force-quit:

- **Android** with a surviving foreground service *should* keep producing fixes.
  If fixes stop dead at the swipe, `expo-location` has failed the headline
  requirement.
- **iOS** will not relaunch the app for standard location updates. Look for
  whether it *ever* comes back — via significant location change — and how long
  that took. Zero fixes after the swipe on iOS is the expected result, not a bug.

## Pass / fail

Judge **screen-locked, backgrounded** behaviour — not force-quit, which is scored
separately and leniently.

| Criterion | Pass | Notes |
|---|---|---|
| Max gap, screen locked, app backgrounded | **< 5 min** on every device | Buddy positions that are 15 minutes stale don't answer "where is Jamie right now" |
| Max gap, after force-quit (Android) | < 5 min | Foreground service should survive |
| Max gap, after force-quit (iOS) | Resumes at all, within ~15 min or on significant movement | Continuous tracking after iOS force-quit is not achievable by any library |
| Samsung/Xiaomi, battery optimisation ON | Max gap < 5 min | The single most likely place to fail |
| Battery drain | **< 10%/hr**, ideally trending toward 5% | Continuous high-accuracy GPS realistically costs 5–10%/hr. Do not fail at 4%/hr |
| Median accuracy | < 30m | Sanity check |

### Decision rule

- **All devices pass** → stay on `expo-location`.
- **Only Samsung/Xiaomi fails, and only with optimisation on** → borderline;
  in-app "exclude from battery optimisation" prompt may be enough.
- **Any stock device fails the screen-locked criterion** → adopt Transistorsoft
  without another round of tuning.
