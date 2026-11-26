import { useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { extractInviteCode } from '@/lib/invite';
import { colors, radius, space, type } from '@/lib/theme';

export default function ScanInviteScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [hint, setHint] = useState<string | null>(null);
  const handled = useRef(false);

  const goJoin = (code: string) => {
    router.replace({ pathname: '/onboarding/join', params: { code } });
  };

  const onScanned = ({ data }: { data: string }) => {
    if (handled.current) return;
    const code = extractInviteCode(data);
    if (!code) {
      setHint('Not a Trailmates invite — point at the trip QR');
      return;
    }
    handled.current = true;
    goJoin(code);
  };

  if (Platform.OS === 'web') {
    return (
      <View style={[styles.root, styles.padded, { paddingTop: insets.top + space.xl }]}>
        <Text style={styles.title}>Scan a trip QR</Text>
        <Text style={styles.body}>
          QR join needs the phone app. On web, type or paste the eight-character code instead.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/onboarding/join')}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Join with a code</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
        >
          <Text style={styles.ghostText}>Back</Text>
        </Pressable>
      </View>
    );
  }

  if (!permission) {
    return <View style={styles.root} />;
  }

  if (!permission.granted) {
    return (
      <View style={[styles.root, styles.padded, { paddingTop: insets.top + space.xl }]}>
        <Text style={styles.title}>Camera access</Text>
        <Text style={styles.body}>
          Trailmates uses the camera only to read a trip invite QR — the same one shown on Trip.
        </Text>
        <Pressable
          accessibilityRole="button"
          onPress={() => void requestPermission()}
          style={({ pressed }) => [styles.primary, pressed && styles.pressed]}
        >
          <Text style={styles.primaryText}>Allow camera</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/onboarding/join')}
          style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
        >
          <Text style={styles.ghostText}>Type the code instead</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        onBarcodeScanned={onScanned}
      />
      <View pointerEvents="none" style={styles.mask}>
        <View style={styles.frame} />
        <Text style={styles.scanHint}>
          {hint ?? 'Point at the QR on their Trip screen'}
        </Text>
      </View>
      <View style={[styles.topBar, { paddingTop: insets.top + space.sm }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close scanner"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.close, pressed && styles.pressed]}
        >
          <Text style={styles.closeText}>Close</Text>
        </Pressable>
      </View>
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + space.lg }]}>
        <Pressable
          accessibilityRole="button"
          onPress={() => router.replace('/onboarding/join')}
          style={({ pressed }) => [styles.ghost, pressed && styles.pressed]}
        >
          <Text style={styles.ghostText}>Type the code instead</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.ground },
  padded: { paddingHorizontal: space.xl, gap: space.md },
  title: { color: colors.text, ...type.title },
  body: { color: colors.textSoft, ...type.body },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingVertical: space.lg,
    alignItems: 'center',
    minHeight: 56,
    justifyContent: 'center',
    marginTop: space.sm,
  },
  primaryText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  ghost: {
    paddingVertical: space.md,
    alignItems: 'center',
  },
  ghostText: { color: colors.text, ...type.label },
  pressed: { opacity: 0.75 },
  mask: {
    // StyleSheet.absoluteFillObject no longer exists in this React Native version.
    position: 'absolute',
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.lg,
  },
  frame: {
    width: 240,
    height: 240,
    borderRadius: radius.lg,
    borderWidth: 3,
    borderColor: colors.text,
    backgroundColor: 'transparent',
  },
  scanHint: {
    color: colors.text,
    ...type.label,
    textAlign: 'center',
    paddingHorizontal: space.xl,
    textShadowColor: '#000',
    textShadowRadius: 8,
  },
  topBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: space.lg,
    alignItems: 'flex-start',
  },
  close: {
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm,
    borderWidth: 1,
    borderColor: colors.line,
  },
  closeText: { color: colors.text, ...type.label },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    alignItems: 'center',
  },
});
