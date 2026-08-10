import type { ExpoConfig } from 'expo/config';

/**
 * Phase 0 spike. Separate bundle id from the real app on purpose — installing
 * this alongside a future Buddy Tracker build must never overwrite it, and the
 * spike's permission grants should not be mistaken for the product's.
 */
const config: ExpoConfig = {
  name: 'BT Location Spike',
  slug: 'bt-location-spike',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'dark',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'uk.co.heroseo.buddytracker.spike',
    infoPlist: {
      // Without this the app is suspended on background and the whole test is
      // meaningless. The expo-location plugin adds it via
      // isIosBackgroundLocationEnabled, but it is declared here too so that a
      // plugin change can never silently remove it.
      UIBackgroundModes: ['location'],
    },
  },
  android: {
    package: 'uk.co.heroseo.buddytracker.spike',
    adaptiveIcon: {
      backgroundColor: '#0d1117',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'WAKE_LOCK',
    ],
  },
  plugins: [
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Buddy Tracker uses your location to show where you are relative to the rest of your party.',
        locationAlwaysAndWhenInUsePermission:
          'Buddy Tracker needs background location so your party can still see where you are when your phone is in your pocket or the screen is off.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    'expo-sqlite',
    'expo-sharing',
  ],
};

export default config;
