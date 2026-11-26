/**
 * Lightweight Open-Meteo fetch (no API key). Forecast for the party's position.
 * Copy must not imply mountain-weather safety.
 */

export type WeatherSnapshot = {
  tempC: number;
  windKmh: number;
  code: number;
  fetchedAt: number;
};

export type WeatherAlertLevel = 'none' | 'watch' | 'storm';

export type WeatherAlert = {
  level: WeatherAlertLevel;
  title: string;
  detail: string;
};

export type WeatherBundle = {
  current: WeatherSnapshot;
  /** Short chip text without the condition word — e.g. "12°". */
  tempLabel: string;
  /** Icon for the current WMO code (Ionicons name). */
  icon: WeatherIconName;
  /** Longer detail line for the legend sheet. */
  detailLine: string;
  /** Next few hours, truncated. */
  nextHours: Array<{
    at: number;
    tempC: number;
    code: number;
    precipMm: number;
    windKmh: number;
    icon: WeatherIconName;
  }>;
  alert: WeatherAlert;
  fetchedAt: number;
};

/** Subset of Ionicons names used for weather. */
export type WeatherIconName =
  | 'sunny'
  | 'partly-sunny'
  | 'cloudy'
  | 'cloudy-night'
  | 'rainy'
  | 'thunderstorm'
  | 'snow'
  | 'water'
  | 'umbrella'
  | 'speedometer';

const cache = new Map<string, WeatherBundle>();

function bucket(lat: number, lng: number): string {
  return `${lat.toFixed(2)},${lng.toFixed(2)}`;
}

export function weatherLabel(code: number): string {
  if (code === 0) return 'Clear';
  if (code <= 3) return 'Cloud';
  if (code <= 48) return 'Fog';
  if (code <= 57) return 'Drizzle';
  if (code <= 67) return 'Rain';
  if (code <= 77) return 'Snow';
  if (code <= 82) return 'Showers';
  if (code <= 99) return 'Storm';
  return 'Weather';
}

export function weatherIcon(code: number): WeatherIconName {
  if (code === 0) return 'sunny';
  if (code <= 2) return 'partly-sunny';
  if (code <= 3) return 'cloudy';
  if (code <= 48) return 'cloudy-night';
  if (code <= 57) return 'water';
  if (code <= 67) return 'rainy';
  if (code <= 77) return 'snow';
  if (code <= 82) return 'umbrella';
  if (code <= 99) return 'thunderstorm';
  return 'cloudy';
}

function buildAlert(
  current: WeatherSnapshot,
  hours: WeatherBundle['nextHours']
): WeatherAlert {
  const stormHour = hours.find((h) => h.code >= 95);
  if (current.code >= 95 || stormHour) {
    const when =
      current.code >= 95
        ? 'now'
        : new Date(stormHour!.at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          });
    return {
      level: 'storm',
      title: when === 'now' ? 'Storm conditions' : `Storm risk · ${when}`,
      detail:
        'Thunderstorm possible in this area forecast. Group awareness only — not a mountain weather service.',
    };
  }

  const heavy = hours.find(
    (h) =>
      (h.code >= 80 && h.code < 95) ||
      h.precipMm >= 4 ||
      (h.windKmh >= 55 && h.code >= 61)
  );
  if (heavy || current.windKmh >= 55 || (current.code >= 80 && current.code < 95)) {
    const when = heavy
      ? new Date(heavy.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : 'soon';
    return {
      level: 'watch',
      title: `Weather watch · ${when}`,
      detail:
        'Heavier rain, showers or strong wind in the area forecast. Check a proper mountain forecast before you go.',
    };
  }

  return {
    level: 'none',
    title: '',
    detail: '',
  };
}

/** @deprecated Prefer fetchWeatherBundle — kept for call sites that only need current. */
export async function fetchWeather(lat: number, lng: number): Promise<WeatherSnapshot | null> {
  const bundle = await fetchWeatherBundle(lat, lng);
  return bundle?.current ?? null;
}

export async function fetchWeatherBundle(
  lat: number,
  lng: number
): Promise<WeatherBundle | null> {
  const key = bucket(lat, lng);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.fetchedAt < 15 * 60_000) return hit;

  const url =
    `https://api.open-meteo.com/v1/forecast` +
    `?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}` +
    `&current=temperature_2m,weather_code,wind_speed_10m` +
    `&hourly=temperature_2m,weather_code,precipitation,wind_speed_10m` +
    `&forecast_hours=24&wind_speed_unit=kmh&timezone=auto`;

  try {
    const res = await fetch(url);
    if (!res.ok) return hit ?? null;
    const json = (await res.json()) as {
      current?: {
        time?: string;
        temperature_2m?: number;
        weather_code?: number;
        wind_speed_10m?: number;
      };
      hourly?: {
        time?: string[];
        temperature_2m?: number[];
        weather_code?: number[];
        precipitation?: number[];
        wind_speed_10m?: number[];
      };
    };
    const c = json.current;
    if (c?.temperature_2m == null || c.weather_code == null || c.wind_speed_10m == null) {
      return hit ?? null;
    }

    const current: WeatherSnapshot = {
      tempC: c.temperature_2m,
      windKmh: c.wind_speed_10m,
      code: c.weather_code,
      fetchedAt: Date.now(),
    };

    const nextHours: WeatherBundle['nextHours'] = [];
    const times = json.hourly?.time ?? [];
    const now = Date.now();
    for (let i = 0; i < times.length && nextHours.length < 12; i++) {
      const at = new Date(times[i]).getTime();
      if (at < now - 30 * 60_000) continue;
      const code = Number(json.hourly?.weather_code?.[i]);
      const tempC = Number(json.hourly?.temperature_2m?.[i]);
      const precipMm = Number(json.hourly?.precipitation?.[i] ?? 0);
      const windKmh = Number(json.hourly?.wind_speed_10m?.[i]);
      if (!Number.isFinite(code) || !Number.isFinite(tempC)) continue;
      nextHours.push({
        at,
        tempC,
        code,
        precipMm: Number.isFinite(precipMm) ? precipMm : 0,
        windKmh: Number.isFinite(windKmh) ? windKmh : 0,
        icon: weatherIcon(code),
      });
    }

    const alert = buildAlert(current, nextHours);
    const label = weatherLabel(current.code);
    const later = nextHours[3] ?? nextHours[nextHours.length - 1];
    const laterBit = later
      ? ` · later ${weatherLabel(later.code).toLowerCase()} ${Math.round(later.tempC)}°`
      : '';

    const bundle: WeatherBundle = {
      current,
      tempLabel: `${Math.round(current.tempC)}°`,
      icon: weatherIcon(current.code),
      detailLine:
        `${label} · ${Math.round(current.tempC)}°C · wind ${Math.round(current.windKmh)} km/h` +
        laterBit +
        ` · area forecast only — not a mountain weather service`,
      nextHours,
      alert,
      fetchedAt: Date.now(),
    };
    cache.set(key, bundle);
    return bundle;
  } catch {
    return hit ?? null;
  }
}
