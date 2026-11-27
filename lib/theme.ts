/**
 * "Daylight teal": a light theme, chosen so the screen reads in sun over a
 * pale map. One accent (a deep teal, dark enough for white text on it), amber
 * for "take a look", and red kept for SOS and destructive actions only.
 *
 * Light-only for now. Styles are built once from these constants, so a night
 * mode that follows the phone means moving every screen to a theme hook first.
 */

export const colors = {
  /** The page behind cards. */
  ground: '#EEF3F2',
  /** Cards, tiles and rows. */
  surface: '#FFFFFF',
  /** Panels and sheets that float over the map or the page. */
  surfaceRaised: '#F7FAF9',
  line: '#D3E0DD',

  text: '#12272A',
  textSoft: '#4F6669',
  textFaint: '#70878A',

  accent: '#0E8A80',
  accentSoft: '#D5F0EC',
  /** Text and icons on an accent fill. */
  onAccent: '#FFFFFF',

  ok: '#2E8B4A',
  warn: '#B4730E',
  warnSoft: '#FCF1DC',
  danger: '#D93A3A',
  dangerSoft: '#FBE4E4',

  /** Member pin colours. Stable per user so a pin keeps its identity. */
  pins: ['#3B82F6', '#EC7C30', '#22B8A6', '#B57BEE', '#E5484D', '#6BA83F'],

  /**
   * Route overlays on outdoors tiles. Idle party routes stay magenta so they
   * don't hide under vegetation; the route you're following is green. The
   * recorded "covered" trail is amber so it doesn't collide with the blue nav
   * puck.
   */
  route: '#C026D3',
  routeFollow: '#0E8A80',
  routeCasing: '#FFFFFF',
  routeIdle: '#9B5DE5',
  trailSelf: '#F59E0B',
  /** OSM footpaths / tracks overlay — AllTrails-style coral. */
  osmPath: '#FC5A1B',
} as const;

export const markerColors = {
  hazard: '#E5484D',
  water: '#3B82F6',
  camp: '#D9A02B',
  viewpoint: '#22B8A6',
  meet_here: '#F472B6',
  cars: '#94A3B8',
  summit: '#FBBF24',
  bail_out: '#FB923C',
} as const;

export const space = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const radius = {
  sm: 6,
  md: 10,
  lg: 14,
  pill: 999,
} as const;

/**
 * Explicit lineHeights + no caption letterSpacing — Android otherwise clips
 * descenders (and trailing glyphs) inside tight pills/chips.
 */
export const type = {
  display: {
    fontSize: 32,
    lineHeight: 40,
    fontWeight: '700' as const,
    letterSpacing: -0.5,
  },
  title: { fontSize: 20, lineHeight: 26, fontWeight: '700' as const },
  heading: { fontSize: 16, lineHeight: 22, fontWeight: '600' as const },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' as const },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '500' as const },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500' as const },
} as const;

/** A position older than this is shown faded, with an age badge. */
export const STALE_AFTER_MS = 2 * 60 * 1000;

export function pinColor(index: number): string {
  return colors.pins[index % colors.pins.length];
}
