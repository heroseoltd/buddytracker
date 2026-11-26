/**
 * Ordnance Survey National Grid references from a GPS position.
 *
 * Mountain rescue in Great Britain asks for a grid reference, not lat/lng, so
 * the app shows one for the user's position and on every SOS.
 *
 * WGS84 → OSGB36 uses the 7-parameter Helmert transform, which is good to about
 * 5 m. The definitive OSTN15 grid-shift needs a multi-megabyte lookup table; a
 * 10 m (8-figure) reference does not justify shipping that.
 */

export type OsGridRef = {
  /** Metres east of the grid's false origin. */
  easting: number;
  /** Metres north of the grid's false origin. */
  northing: number;
  /** The two-letter 100 km square, e.g. `NY`. */
  letters: string;
};

const toRad = (deg: number) => (deg * Math.PI) / 180;

// Ellipsoids.
const WGS84 = { a: 6_378_137, b: 6_356_752.314245 };
const AIRY_1830 = { a: 6_377_563.396, b: 6_356_256.909 };

// Helmert parameters, WGS84 → OSGB36.
const TX = -446.448;
const TY = 125.157;
const TZ = -542.06;
const SCALE = 1 + 20.4894e-6;
const ARCSEC = Math.PI / (180 * 3600);
const RX = -0.1502 * ARCSEC;
const RY = -0.247 * ARCSEC;
const RZ = -0.8421 * ARCSEC;

// National Grid Transverse Mercator projection.
const F0 = 0.9996012717;
const PHI0 = toRad(49);
const LAMBDA0 = toRad(-2);
const E0 = 400_000;
const N0 = -100_000;

const GRID_WIDTH_M = 700_000;
const GRID_HEIGHT_M = 1_300_000;

/**
 * WGS84 lat/lng (radians) → OSGB36 lat/lng (radians).
 *
 * Height is taken as zero on the ellipsoid: a phone's altitude is too noisy to
 * trust, and a kilometre of height error moves the result by well under a metre.
 */
function wgs84ToOsgb36(phi: number, lambda: number): { phi: number; lambda: number } {
  // Geodetic → cartesian on WGS84.
  const e2 = 1 - (WGS84.b * WGS84.b) / (WGS84.a * WGS84.a);
  const nu = WGS84.a / Math.sqrt(1 - e2 * Math.sin(phi) ** 2);
  const x1 = nu * Math.cos(phi) * Math.cos(lambda);
  const y1 = nu * Math.cos(phi) * Math.sin(lambda);
  const z1 = nu * (1 - e2) * Math.sin(phi);

  // Helmert (small-angle form).
  const x2 = TX + x1 * SCALE - y1 * RZ + z1 * RY;
  const y2 = TY + x1 * RZ + y1 * SCALE - z1 * RX;
  const z2 = TZ - x1 * RY + y1 * RX + z1 * SCALE;

  // Cartesian → geodetic on Airy 1830, iterating latitude until it settles.
  const airyE2 = 1 - (AIRY_1830.b * AIRY_1830.b) / (AIRY_1830.a * AIRY_1830.a);
  const p = Math.hypot(x2, y2);
  let lat = Math.atan2(z2, p * (1 - airyE2));
  for (let i = 0; i < 10; i++) {
    const nuAiry = AIRY_1830.a / Math.sqrt(1 - airyE2 * Math.sin(lat) ** 2);
    const next = Math.atan2(z2 + airyE2 * nuAiry * Math.sin(lat), p);
    const settled = Math.abs(next - lat) < 1e-12;
    lat = next;
    if (settled) break;
  }

  return { phi: lat, lambda: Math.atan2(y2, x2) };
}

/**
 * Project an OSGB36 (Airy 1830) lat/lng in degrees onto the National Grid.
 *
 * Exported so the projection can be tested on its own against the Ordnance
 * Survey worked example, separately from the datum shift.
 */
export function osgb36ToGrid(
  latDeg: number,
  lngDeg: number
): { easting: number; northing: number } {
  const phi = toRad(latDeg);
  const lambda = toRad(lngDeg);
  const { a, b } = AIRY_1830;

  const e2 = 1 - (b * b) / (a * a);
  const n = (a - b) / (a + b);
  const n2 = n * n;
  const n3 = n2 * n;

  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tan2 = Math.tan(phi) ** 2;
  const tan4 = tan2 * tan2;

  const nu = (a * F0) / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  const rho = (a * F0 * (1 - e2)) / (1 - e2 * sinPhi * sinPhi) ** 1.5;
  const eta2 = nu / rho - 1;

  // Meridional arc from the true origin's latitude.
  const dPhi = phi - PHI0;
  const sPhi = phi + PHI0;
  const M =
    b *
    F0 *
    ((1 + n + (5 / 4) * n2 + (5 / 4) * n3) * dPhi -
      (3 * n + 3 * n2 + (21 / 8) * n3) * Math.sin(dPhi) * Math.cos(sPhi) +
      ((15 / 8) * n2 + (15 / 8) * n3) * Math.sin(2 * dPhi) * Math.cos(2 * sPhi) -
      (35 / 24) * n3 * Math.sin(3 * dPhi) * Math.cos(3 * sPhi));

  const I = M + N0;
  const II = (nu / 2) * sinPhi * cosPhi;
  const III = (nu / 24) * sinPhi * cosPhi ** 3 * (5 - tan2 + 9 * eta2);
  const IIIA = (nu / 720) * sinPhi * cosPhi ** 5 * (61 - 58 * tan2 + tan4);
  const IV = nu * cosPhi;
  const V = (nu / 6) * cosPhi ** 3 * (nu / rho - tan2);
  const VI =
    (nu / 120) * cosPhi ** 5 * (5 - 18 * tan2 + tan4 + 14 * eta2 - 58 * tan2 * eta2);

  const dL = lambda - LAMBDA0;

  return {
    easting: E0 + IV * dL + V * dL ** 3 + VI * dL ** 5,
    northing: I + II * dL ** 2 + III * dL ** 4 + IIIA * dL ** 6,
  };
}

/** The two-letter 100 km square containing an in-grid easting/northing. */
function gridLetters(easting: number, northing: number): string {
  const e100k = Math.floor(easting / 100_000);
  const n100k = Math.floor(northing / 100_000);

  // Squares are lettered A–Z in 5×5 blocks from the north-west, skipping I.
  let first = 19 - n100k - ((19 - n100k) % 5) + Math.floor((e100k + 10) / 5);
  let second = (((19 - n100k) * 5) % 25) + (e100k % 5);
  if (first > 7) first++;
  if (second > 7) second++;

  return String.fromCharCode(65 + first, 65 + second);
}

/**
 * WGS84 position → National Grid. `null` outside the grid (anywhere that is not
 * Great Britain and its near waters) or for non-finite input.
 */
export function wgs84ToOsGrid(lat: number, lng: number): OsGridRef | null {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;

  const osgb = wgs84ToOsgb36(toRad(lat), toRad(lng));
  const { easting, northing } = osgb36ToGrid(
    (osgb.phi * 180) / Math.PI,
    (osgb.lambda * 180) / Math.PI
  );

  if (!Number.isFinite(easting) || !Number.isFinite(northing)) return null;
  if (easting < 0 || easting >= GRID_WIDTH_M) return null;
  if (northing < 0 || northing >= GRID_HEIGHT_M) return null;

  return { easting, northing, letters: gridLetters(easting, northing) };
}

/**
 * `NY 2154 0721` (8 figures, the default), `NY 215 072` (6) or `NY 21542 07219`
 * (10).
 *
 * Truncates rather than rounds: a grid reference names the south-west corner of
 * the square you are in, so rounding up would put you in the neighbouring one.
 */
export function formatOsGridRef(ref: OsGridRef, digits: 6 | 8 | 10 = 8): string {
  const perAxis = digits / 2;
  const within = (metres: number) =>
    String(Math.floor(metres) % 100_000)
      .padStart(5, '0')
      .slice(0, perAxis);

  return `${ref.letters} ${within(ref.easting)} ${within(ref.northing)}`;
}

/** Grid reference string for a WGS84 position, or `null` outside Great Britain. */
export function osGridRefFor(lat: number, lng: number, digits?: 6 | 8 | 10): string | null {
  const ref = wgs84ToOsGrid(lat, lng);
  return ref ? formatOsGridRef(ref, digits) : null;
}
