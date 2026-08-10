import * as Location from 'expo-location';

/**
 * The configuration under test.
 *
 * Every export records this block verbatim, so a set of walk results is always
 * attributable to the settings that produced it. Change it between walks
 * deliberately, one variable at a time — not mid-walk.
 */

export const LOCATION_TASK = 'buddy-tracker-spike-location';

export const TRACKING_CONFIG: Location.LocationTaskOptions = {
  // High (~10m) rather than BestForNavigation. BestForNavigation is the battery
  // worst case and is more accuracy than this product needs; if High fails the
  // reliability bar there is no point testing anything cheaper.
  accuracy: Location.Accuracy.High,

  // Android only. iOS has no time-based interval — CoreLocation emits on
  // movement, so distanceInterval and deferredUpdatesInterval are the only real
  // controls there. Expect the two platforms to produce different fix cadences
  // from this same config; that is the API, not a bug in the spike.
  timeInterval: 30_000,

  distanceInterval: 20,

  // 0 = deliver immediately rather than batching. Batched delivery would make
  // delivery lag look like a tracking gap, which is the specific thing this
  // spike exists to measure.
  deferredUpdatesInterval: 0,

  // iOS. Leaving this at true lets CoreLocation decide the user has stopped and
  // silently stop delivering — it would read as a tracking failure when it is
  // really an opt-in power saving. Must stay false.
  pausesUpdatesAutomatically: false,

  activityType: Location.LocationActivityType.Fitness,

  // Shows the blue background-location pill on iOS. Keep on for the spike: it
  // tells the tester at a glance whether iOS still considers tracking live.
  showsBackgroundLocationIndicator: true,

  // Android. The foreground service is what keeps tracking alive when the app is
  // backgrounded.
  foregroundService: {
    notificationTitle: 'Buddy Tracker spike',
    notificationBody: 'Logging background location fixes',
    notificationColor: '#1f6feb',
    // false = the service is NOT torn down when the app task is destroyed, which
    // is what gives tracking a chance of surviving a swipe-away on Android.
    killServiceOnDestroy: false,
  },
};

/** Preset markers the tester taps at each step of the protocol. */
export const NOTE_PRESETS = [
  'screen locked',
  'app swiped away',
  'app reopened',
  'entered low signal',
  'back in signal',
] as const;
