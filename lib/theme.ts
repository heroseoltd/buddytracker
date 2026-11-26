/**
 * Dark-only, deliberately. An app read at arm's length on a hillside in poor
 * light wants high contrast and no bright field; a light theme is a later
 * decision that needs a real screen outdoors to judge, not a guess indoors.
 */

export const colors = {
  ground: '#0B0F14',
  surface: '#141A21',
  surfaceRaised: '#1B232C',
  line: '#26313C',

  text: '#E8EDF2',
  textSoft: '#94A3B1',
  textFaint: '#63717F',

  accent: '#3B82F6',
  accentSoft: '#1E3A5F',

  ok: '#3FB950',
  warn: '#D9A02B',
  danger: '#E5484D',
  dangerSoft: '#3A1518',

  /** Member pin colours. Stable per user so a pin keeps its identity. */
  pins: ['#3B82F6', '#EC7C30', '#22B8A6', '#B57BEE', '#E5484D', '#6BA83F'],

  /**
   * Route overlays on outdoors tiles. Idle party routes stay magenta so they
   * don't hide under vegetation; the route you're following is green. The
   * recorded "covered" trail is amber so it doesn't collide with the blue nav
   * puck.
   */
  route: '#FF2BD6',
  routeFollow: '#22C55E',
  routeCasing: '#0B0F14',
  routeIdle: '#C026D3',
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
