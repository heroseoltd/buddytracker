import type { ExpoConfig } from 'expo/config';
import { withAndroidManifest } from 'expo/config-plugins';

const mapboxAccessToken = process.env.EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN ?? '';
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL ?? '';
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? '';
const sentryDsn = process.env.EXPO_PUBLIC_SENTRY_DSN ?? '';

const config: ExpoConfig = {
  name: 'Trailmates',
  slug: 'buddy-tracker',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'buddytracker',
  userInterfaceStyle: 'light',
  ios: {
    supportsTablet: false,
    bundleIdentifier: 'uk.co.heroseo.buddytracker',
    infoPlist: {
      UIBackgroundModes: ['location'],
      NSLocationWhenInUseUsageDescription:
        'Trailmates shares your position with your party while you are outdoors.',
      NSLocationAlwaysAndWhenInUseUsageDescription:
        'Trailmates can keep sharing your position with your party when the app is in the background.',
      NSLocationAlwaysUsageDescription:
        'Trailmates can keep sharing your position with your party when the app is in the background.',
      NSBluetoothAlwaysUsageDescription:
        'Trailmates uses Bluetooth so party members nearby can chat when there is no mobile signal.',
      NSBluetoothPeripheralUsageDescription:
        'Trailmates uses Bluetooth so party members nearby can chat when there is no mobile signal.',
      NSCameraUsageDescription:
        'Trailmates uses the camera to scan a trip invite QR code.',
    },
  },
  android: {
    package: 'uk.co.heroseo.buddytracker',
    permissions: [
      'ACCESS_COARSE_LOCATION',
      'ACCESS_FINE_LOCATION',
      'ACCESS_BACKGROUND_LOCATION',
      'FOREGROUND_SERVICE',
      'FOREGROUND_SERVICE_LOCATION',
      'BLUETOOTH',
      'BLUETOOTH_ADMIN',
      'BLUETOOTH_SCAN',
      'BLUETOOTH_CONNECT',
      'BLUETOOTH_ADVERTISE',
      'CAMERA',
    ],
    adaptiveIcon: {
      backgroundColor: '#0B0F14',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  web: {
    output: 'static',
    favicon: './assets/images/favicon.png',
  },
  plugins: [
    'expo-router',
    'expo-image',
    [
      'expo-camera',
      {
        cameraPermission: 'Trailmates uses the camera to scan a trip invite QR code.',
        recordAudioAndroid: false,
      },
    ],
    [
      'expo-image-picker',
      {
        photosPermission:
          'Trailmates lets you attach a photo to a map marker for your party.',
      },
    ],
    'expo-document-picker',
    'expo-sharing',
    [
      'expo-splash-screen',
      {
        backgroundColor: '#F4F8F7',
        image: './assets/images/splash-icon.png',
        imageWidth: 96,
      },
    ],
    [
      '@rnmapbox/maps',
      {
        RNMapboxMapsVersion: '11.20.3',
      },
    ],
    [
      'expo-location',
      {
        locationWhenInUsePermission:
          'Trailmates shares your position with your party while you are outdoors.',
        locationAlwaysAndWhenInUsePermission:
          'Trailmates can keep sharing your position with your party when the app is in the background.',
        isIosBackgroundLocationEnabled: true,
        isAndroidBackgroundLocationEnabled: true,
        isAndroidForegroundServiceEnabled: true,
      },
    ],
    [
      'react-native-ble-plx',
      {
        isBackgroundEnabled: false,
        modes: ['peripheral', 'central'],
        bluetoothAlwaysPermission:
          'Trailmates uses Bluetooth so party members nearby can chat when there is no mobile signal.',
      },
    ],
    ...(sentryDsn ? (['@sentry/react-native/expo'] as const) : []),
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    mapboxAccessToken,
    supabaseUrl,
    supabaseAnonKey,
    sentryDsn,
  },
};

export default withAndroidManifest(config, (mod) => {
  const manifest = mod.modResults.manifest as {
    queries?: Array<Record<string, unknown>>;
  };
  const queries = (manifest.queries ??= []);
  for (const name of [
    'com.garmin.android.apps.connectmobile',
    'com.garmin.android.apps.explore',
  ]) {
    const exists = queries.some((q) => {
      const pkg = q.package as Array<{ $: { 'android:name': string } }> | undefined;
      return pkg?.[0]?.$?.['android:name'] === name;
    });
    if (!exists) {
      queries.push({ package: [{ $: { 'android:name': name } }] });
    }
  }
  return mod;
});
