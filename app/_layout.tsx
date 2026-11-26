import { Stack } from 'expo-router/stack';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { DialogHost } from '@/components/DialogHost';
import { colors } from '@/lib/theme';

// Define the background task at module load before starting updates.
import '@/lib/backgroundLocation';

/**
 * Keep first paint dead simple. Do not call SplashScreen.preventAutoHideAsync —
 * if the root layout throws before hideAsync, the splash stays forever (blank
 * dark screen). Expo Router hides the splash when this layout mounts.
 */
export default function RootLayout() {
  useEffect(() => {
    let stopSim: (() => void) | undefined;
    let stopCheckIn: (() => void) | undefined;
    let stopInvites: (() => void) | undefined;
    let stopNotif: (() => void) | undefined;

    const onAppActive = () => {
      void import('@/lib/location').then(({ resumeLocationTracking }) =>
        resumeLocationTracking()
      );
      void import('@/lib/store').then(({ isLiveParty, restartLivePartyBle }) => {
        if (isLiveParty()) void restartLivePartyBle();
      });
    };

    const appSub = AppState.addEventListener('change', (next) => {
      if (next === 'active') onAppActive();
    });

    void (async () => {
      try {
        const { initSentry } = await import('@/lib/sentry');
        initSentry();
      } catch (e) {
        console.warn('sentry init failed', e);
      }

      try {
        const { warmMapbox } = await import('@/lib/mapboxWarm');
        warmMapbox();
      } catch (e) {
        console.warn('mapbox warm failed', e);
      }

      try {
        const { restoreLiveParty, bindIdleIdentity } = await import('@/lib/store');
        await restoreLiveParty();
        await bindIdleIdentity();
      } catch (e) {
        console.warn('restore live party failed', e);
      }

      try {
        const { startSimulation } = await import('@/lib/store');
        stopSim = startSimulation();
      } catch (e) {
        console.warn('simulation start failed', e);
      }

      try {
        const { startCheckInMonitor } = await import('@/lib/checkIn');
        stopCheckIn = startCheckInMonitor();
      } catch (e) {
        console.warn('check-in monitor failed', e);
      }

      try {
        const { loadLastKnownFix } = await import('@/lib/lastKnownLocation');
        const { seedSelfPositionFromCache } = await import('@/lib/store');
        const cached = await loadLastKnownFix();
        if (cached) seedSelfPositionFromCache(cached);
      } catch (e) {
        console.warn('cached fix load failed', e);
      }

      try {
        const { loadMyName } = await import('@/lib/myName');
        await loadMyName();
      } catch (e) {
        console.warn('name load failed', e);
      }

      try {
        const { loadPreferences } = await import('@/lib/preferences');
        await loadPreferences();
      } catch (e) {
        console.warn('preferences load failed', e);
      }

      try {
        const { loadMapStyle } = await import('@/lib/mapStyle');
        await loadMapStyle();
      } catch (e) {
        console.warn('map style load failed', e);
      }

      try {
        const { resumeLocationTracking } = await import('@/lib/location');
        await resumeLocationTracking();
      } catch (e) {
        console.warn('location start failed', e);
      }

      try {
        const { registerForPushNotifications, startNotificationRouting } = await import(
          '@/lib/push'
        );
        stopNotif = startNotificationRouting();
        await registerForPushNotifications();
      } catch (e) {
        console.warn('push register failed', e);
      }

      try {
        const { startPartyInviteSync } = await import('@/lib/partyInvites');
        stopInvites = await startPartyInviteSync();
      } catch (e) {
        console.warn('party invite sync failed', e);
      }
    })();

    return () => {
      appSub.remove();
      stopSim?.();
      stopCheckIn?.();
      stopInvites?.();
      stopNotif?.();
    };
  }, []);

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.ground },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.ground },
        }}
      >
        <Stack.Screen name="index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/join" options={{ title: 'Join a trip' }} />
        <Stack.Screen name="onboarding/scan" options={{ title: 'Scan invite', headerShown: false }} />
        <Stack.Screen name="plan" options={{ title: 'Plan a route' }} />
        <Stack.Screen name="trip-plan" options={{ title: 'Plan a trip' }} />
        <Stack.Screen name="contacts" options={{ title: 'Contacts' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="buddy/[id]" options={{ title: '' }} />
      </Stack>
      {/* Every menu and confirmation in the app is drawn here (see lib/dialog). */}
      <DialogHost />
    </>
  );
}
