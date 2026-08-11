import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';

import { MapLegend, PartyMap } from '@/components/PartyMap';
import { useParty } from '@/hooks/useParty';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { addMarker } from '@/lib/store';
import { colors, markerColors, radius, space, type } from '@/lib/theme';
import type { MarkerType } from '@/types/party';

const MARKER_TYPES: MarkerType[] = ['hazard', 'water', 'camp', 'viewpoint'];

export default function MapScreen() {
  const { self, buddies, markers, nearbyCount } = usePartyPositions();
  const { isOnline, setOnline, queuedWrites, isSharing } = useParty();
  const { width } = useWindowDimensions();
  const [adding, setAdding] = useState(false);

  // useWindowDimensions reports 0 before the first layout pass, which would make
  // this negative and hand the SVG a negative width.
  const size = Math.max(240, Math.min(width - space.lg * 2, 420));

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={styles.mapWrap}>
        <PartyMap self={self} buddies={buddies} markers={markers} size={size} />
      </View>

      <MapLegend nearbyCount={nearbyCount} />

      {!isSharing ? (
        <View style={[styles.banner, styles.bannerWarn]}>
          <Text style={styles.bannerText}>
            Sharing is paused. The party cannot see where you are.
          </Text>
        </View>
      ) : null}

      {/* The user's own sync state. Silence while a queue drains is what makes
          people think the app has died. */}
      <View style={[styles.banner, isOnline ? styles.bannerOk : styles.bannerWarn]}>
        <Text style={styles.bannerText}>
          {isOnline
            ? 'Synced — everything sent'
            : `Offline · ${queuedWrites} ${queuedWrites === 1 ? 'position' : 'positions'} waiting to send`}
        </Text>
        <Pressable onPress={() => setOnline(!isOnline)} accessibilityRole="button">
          <Text style={styles.bannerAction}>{isOnline ? 'Simulate signal loss' : 'Restore signal'}</Text>
        </Pressable>
      </View>

      <View style={styles.section}>
        <View style={styles.sectionHead}>
          <Text style={styles.sectionTitle}>Markers</Text>
          <Pressable onPress={() => setAdding((v) => !v)} accessibilityRole="button">
            <Text style={styles.link}>{adding ? 'Cancel' : 'Add here'}</Text>
          </Pressable>
        </View>

        {adding ? (
          <View style={styles.markerPicker}>
            {MARKER_TYPES.map((t) => (
              <Pressable
                key={t}
                accessibilityRole="button"
                onPress={() => {
                  if (self) {
                    addMarker({
                      userId: null,
                      type: t,
                      note: null,
                      lat: self.lat,
                      lng: self.lng,
                    });
                  }
                  setAdding(false);
                }}
                style={({ pressed }) => [
                  styles.markerChip,
                  { borderColor: markerColors[t] },
                  pressed && styles.pressed,
                ]}
              >
                <View style={[styles.markerDot, { backgroundColor: markerColors[t] }]} />
                <Text style={styles.markerChipText}>{t}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {markers.map((m) => (
          <View key={m.id} style={styles.markerRow}>
            <View style={[styles.markerDot, { backgroundColor: markerColors[m.type] }]} />
            <View style={styles.markerBody}>
              <Text style={styles.markerType}>{m.type}</Text>
              {m.note ? <Text style={styles.markerNote}>{m.note}</Text> : null}
            </View>
          </View>
        ))}
      </View>

      <Text style={styles.footnote}>
        Relative-position view standing in for Mapbox. Bearings, distances and staleness are
        computed from the same functions the tiled map will use — only the backdrop is missing.
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.lg, paddingBottom: space.xxl },
  mapWrap: { alignItems: 'center' },
  banner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  bannerOk: { backgroundColor: colors.surface, borderColor: colors.line },
  bannerWarn: { backgroundColor: '#2A2110', borderColor: colors.warn },
  bannerText: { color: colors.text, ...type.label, flexShrink: 1 },
  bannerAction: { color: colors.accent, ...type.label },
  section: { backgroundColor: colors.surface, borderRadius: radius.md, padding: space.lg, gap: space.md },
  sectionHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { color: colors.text, ...type.heading },
  link: { color: colors.accent, ...type.label },
  markerPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  markerChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  markerChipText: { color: colors.text, ...type.caption, textTransform: 'capitalize' },
  pressed: { opacity: 0.7 },
  markerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  markerDot: { width: 10, height: 10, borderRadius: 5, marginTop: 5 },
  markerBody: { flex: 1, gap: 1 },
  markerType: { color: colors.text, ...type.label, textTransform: 'capitalize' },
  markerNote: { color: colors.textFaint, ...type.caption, lineHeight: 15 },
  footnote: { color: colors.textFaint, ...type.caption, lineHeight: 16 },
});
