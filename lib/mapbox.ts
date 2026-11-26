import Constants from 'expo-constants';

/**
 * Public Mapbox access token (pk.*). Loaded from EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN
 * via app.config.ts → expo.extra. Never commit the token.
 */
export function getMapboxToken(): string | null {
  const fromExtra = Constants.expoConfig?.extra?.mapboxAccessToken;
  if (typeof fromExtra === 'string' && fromExtra.startsWith('pk.')) {
    return fromExtra;
  }
  const fromEnv = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN;
  if (typeof fromEnv === 'string' && fromEnv.startsWith('pk.')) {
    return fromEnv;
  }
  return null;
}

export function hasMapboxToken(): boolean {
  return getMapboxToken() != null;
}
