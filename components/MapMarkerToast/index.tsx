import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useParty, useStore } from '@/hooks/useParty';
import { colors, radius, space, type } from '@/lib/theme';
import type { MapMarker, MarkerType } from '@/types/party';

const SHOW_MS = 5_000;

const LABEL: Record<MarkerType, string> = {
  hazard: 'Hazard',
  water: 'Water',
  camp: 'Camp',
  viewpoint: 'Viewpoint',
  meet_here: 'Meet here',
  cars: 'Cars',
  summit: 'Summit',
  bail_out: 'Bail-out',
};

type Toast = {
  id: string;
  title: string;
  body: string;
  marker: MapMarker;
};

type Props = {
  onOpen?: (marker: MapMarker) => void;
};

/**
 * Toast when a party map pin appears (yours or a buddy's).
 */
export function MapMarkerToast({ onOpen }: Props) {
  const state = useStore();
  const { self } = useParty();
  const [toast, setToast] = useState<Toast | null>(null);
  const seenIds = useRef<Set<string> | null>(null);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const markers = state.markers;
    if (seenIds.current == null) {
      seenIds.current = new Set(markers.map((m) => m.id));
      return;
    }

    const fresh = markers.filter((m) => !seenIds.current!.has(m.id));
    for (const m of markers) seenIds.current.add(m.id);
    // Drop removed ids so a re-add can toast again.
    const live = new Set(markers.map((m) => m.id));
    for (const id of [...seenIds.current]) {
      if (!live.has(id)) seenIds.current.delete(id);
    }
    if (fresh.length === 0) return;

    const latest = fresh.reduce((a, b) => (a.createdAt >= b.createdAt ? a : b));
    show(latest);
  }, [state.markers]);

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
    };
  }, []);

  const nameFor = (userId: string | null) => {
    if (!userId) return 'Someone';
    if (userId === self?.userId) return 'You';
    return state.memberships.find((m) => m.userId === userId)?.displayName ?? 'Someone';
  };

  const show = (m: MapMarker) => {
    if (hideTimer.current) clearTimeout(hideTimer.current);
    const who = nameFor(m.userId);
    const label = LABEL[m.type];
    setToast({
      id: m.id,
      title: label,
      body: m.note ? `${who} · ${m.note}` : `${who} placed a ${label.toLowerCase()} pin`,
      marker: m,
    });
    hideTimer.current = setTimeout(() => setToast(null), SHOW_MS);
  };

  if (!toast) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${toast.title}: ${toast.body}. Open pin.`}
      onPress={() => {
        const m = toast.marker;
        setToast(null);
        onOpen?.(m);
      }}
      style={styles.toast}
    >
      <View style={styles.row}>
        <Text style={styles.title} numberOfLines={1}>
          {toast.title}
        </Text>
        <Text style={styles.hint}>Tap for details</Text>
      </View>
      <Text style={styles.body} numberOfLines={2}>
        {toast.body}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  toast: {
    alignSelf: 'stretch',
    backgroundColor: 'rgba(255,255,255,0.97)',
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.accentSoft,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
    gap: 2,
  },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  title: { color: colors.accent, ...type.caption, textTransform: 'uppercase', flex: 1 },
  body: { color: colors.text, ...type.body, lineHeight: 20 },
  hint: { color: colors.textFaint, ...type.caption },
});
