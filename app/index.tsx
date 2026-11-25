import { Redirect } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { colors } from '@/lib/theme';

/**
 * Entry point. Re-bind a live membership if this device is still on a trip
 * (Android often kills the process), then always show Start / Join / Continue.
 * Do not skip the home screen — otherwise you cannot join a different trip.
 */
export default function Index() {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { restoreLiveParty } = await import('@/lib/store');
        await restoreLiveParty();
        const { bindIdleIdentity } = await import('@/lib/store');
        await bindIdleIdentity();
      } catch (e) {
        console.warn('restore live party failed', e);
      }
      if (!cancelled) setReady(true);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  if (!ready) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.ground, justifyContent: 'center', padding: 24 }}>
        <Text style={{ color: colors.text, fontSize: 18, marginBottom: 8 }}>Trailmates</Text>
        <Text style={{ color: colors.textFaint }}>Opening…</Text>
      </View>
    );
  }

  return <Redirect href="/onboarding" />;
}
