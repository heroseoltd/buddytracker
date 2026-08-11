import { DarkTheme, ThemeProvider } from 'expo-router';
import { Stack } from 'expo-router/stack';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';

import { startSimulation } from '@/lib/store';
import { colors } from '@/lib/theme';

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.ground,
    card: colors.surface,
    text: colors.text,
    border: colors.line,
    primary: colors.accent,
  },
};

export default function RootLayout() {
  // The demo's party walks up a hill on a timer. Started once at the root so
  // positions keep advancing across tab switches.
  useEffect(() => startSimulation(), []);

  /**
   * Web only. `output: 'static'` prerenders every route at build time, which
   * bakes in a build-time clock and renders dynamic routes like /buddy/[id]
   * with no params at all — so /buddy/jamie ships HTML saying "Not sharing"
   * and then hydrates into the real screen. React calls that a mismatch and
   * throws. Holding the first paint until mount makes both renders agree.
   *
   * Native starts hydrated, so this costs nothing there.
   */
  const [hydrated, setHydrated] = useState(Platform.OS !== 'web');
  useEffect(() => setHydrated(true), []);

  if (!hydrated) {
    return <View style={{ flex: 1, backgroundColor: colors.ground }} />;
  }

  return (
    <ThemeProvider value={theme}>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.ground },
          headerTintColor: colors.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: colors.ground },
        }}
      >
        <Stack.Screen name="onboarding/index" options={{ headerShown: false }} />
        <Stack.Screen name="onboarding/join" options={{ title: 'Join a trip' }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="buddy/[id]" options={{ title: '' }} />
      </Stack>
    </ThemeProvider>
  );
}
