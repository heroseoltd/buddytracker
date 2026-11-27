/**
 * Product brand — display name and copy. Package id / deep-link scheme stay
 * `buddytracker` until a deliberate migration (store listing + invite links).
 */

export const APP_NAME = 'Trailmates';

export const APP_TAGLINE =
  'Know where your people are on the hill — distance, height, and whether they’re alright.';

export const APP_DISCLAIMER =
  'Trailmates keeps a group aware of each other outdoors. It is not a substitute for a personal locator beacon or a satellite messenger, and it never contacts the emergency services for you.';

/** Teal pin from the mark — use on marketing / home surfaces. */
export const brandColors = {
  teal: '#0E8A80',
  sky: '#3B82F6',
  path: '#94A3B1',
  /** Page background on brand surfaces (the name predates the light theme). */
  night: '#F4F8F7',
  mist: '#E3F0EC',
} as const;
