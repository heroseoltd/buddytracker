# Background location — Phase 0 decision

**Chosen library:** `expo-location` + `expo-task-manager`

**Status:** Provisional — walk test deferred by product choice, not evidence.

**Reasoning:** Proceed with the free Expo stack so Phase 1 product wiring is not
blocked on a commercial licence or a bare-workflow change. Re-run the section 8
criteria in Phase 3 against the real app (protocol in
`docs/background-location-test.md`). Adopt Transistorsoft only if that run fails
the screen-locked / OEM-battery criteria.

**Walk evidence:** None. Device matrix, max-gap, and battery figures were not
collected. Treat reliability as unproven until Phase 3.

**Native build:** Continuous Native Generation — do not commit `ios/` / `android/`.
Revisit only if Transistorsoft forces manual native edits.

---

# Monetisation — free vs paid (provisional)

**Status:** Product radar only — **not enforced in code yet.** Do not ship client-only
gates without server checks. Revisit before App Store billing / RevenueCat.

## Free — basic buddy tracker

| Capability | Free |
|---|---|
| Party size | You + **1** other (2 people total) |
| Live map positions | Yes |
| Distance / bearing / altitude Δ | Yes |
| Pause sharing | Yes |
| In-party SOS + Call 112 shortcut | Yes (do not paywall the safety path) |
| Chat / presets | Yes |
| Trip planning / Snap / GPX follow / My trips | **No** |
| Offline map packs | **No** |
| Watch links / family viewer | **No** |
| Trip brief / rally / map markers / GPX export | **No** (or hazard-only later) |
| BLE / mesh extras | **No** |

## Paid — full trip kit

Everything free has, plus larger parties (target **6–12**), plan/follow/My trips,
offline maps, watch links, trip brief/rally, markers, GPX import/export, no-movement
check-in automation.

## Principles

1. **Don’t paywall SOS or seeing your one buddy.** Trust dies if the emergency path is locked.
2. **Enforce on the server** (`create_party` / `join_party` caps, `route_overlays`,
   `watch_links`, offline entitlements). Client gates are UX only.
3. **Party size is the main wedge**; planning tools are secondary.
4. **Graceful downgrade** on lapse: keep positions visible; freeze planning / watch / offline.
5. **Entitlement rides with the party owner** so anonymous joiners aren’t blocked.
6. **Copy stays honest** — “more of the group + trip tools,” never safer-than-PLB.

## Later implementation sketch

- `profiles.plan` (or RevenueCat → entitlements table)
- `parties.max_members` from owner plan
- Feature flags: `canPlanRoutes`, `canOfflineMaps`, `canWatchLinks`, …
- Soft paywalls from Map tools / Profile — never mid-SOS
