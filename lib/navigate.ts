import { Linking, Platform } from 'react-native';

/**
 * Open the platform maps app pointed at a lat/lng (navigation / drop pin).
 * Does not claim in-app turn-by-turn.
 */
export async function openInMaps(lat: number, lng: number, label = 'Meet here'): Promise<void> {
  const encoded = encodeURIComponent(label);
  const urls =
    Platform.OS === 'ios'
      ? [
          `maps://?daddr=${lat},${lng}&q=${encoded}`,
          `http://maps.apple.com/?daddr=${lat},${lng}&q=${encoded}`,
        ]
      : [
          `google.navigation:q=${lat},${lng}`,
          `geo:${lat},${lng}?q=${lat},${lng}(${encoded})`,
          `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
        ];

  for (const url of urls) {
    try {
      const ok = await Linking.canOpenURL(url);
      if (ok) {
        await Linking.openURL(url);
        return;
      }
    } catch {
      // try next
    }
  }

  await Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${lat},${lng}`);
}

export function formatLatLng(lat: number, lng: number): string {
  const ns = lat >= 0 ? 'N' : 'S';
  const ew = lng >= 0 ? 'E' : 'W';
  return `${Math.abs(lat).toFixed(5)}°${ns}  ${Math.abs(lng).toFixed(5)}°${ew}`;
}
