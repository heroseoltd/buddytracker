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
  teal: '#2DD4BF',
  sky: '#5B9CFF',
  path: '#94A3B1',
  night: '#0B0F14',
  mist: '#121A22',
} as const;
