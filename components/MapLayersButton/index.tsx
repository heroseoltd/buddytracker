import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text } from 'react-native';

import { hasMapboxToken } from '@/lib/mapbox';
import {
  BASEMAP_LABEL,
  getMapStyle,
  setMapBasemap,
  setMapPaths,
  setMapTerrain3d,
  setMapTopo,
  useMapStyle,
  type MapBasemap,
} from '@/lib/mapStyle';
import { colors, radius, type } from '@/lib/theme';
import { showDialog } from '@/lib/dialog';

const BASEMAPS: MapBasemap[] = ['outdoors', 'satellite', 'hybrid'];

export function openMapLayersMenu() {
  const { basemap, terrain3d, paths, topo } = getMapStyle();

  showDialog(
    'Map layers',
    'Tap to switch a layer on or off. 3D terrain uses more battery.',
    [
      ...BASEMAPS.map((id) => ({
        text: id === basemap ? `✓ ${BASEMAP_LABEL[id]} map` : `${BASEMAP_LABEL[id]} map`,
        onPress: () => void setMapBasemap(id),
      })),
      {
        text: topo ? '✓ Contours and woodland' : 'Contours and woodland',
        onPress: () => void setMapTopo(!topo),
      },
      {
        text: paths ? '✓ Footpaths and tracks' : 'Footpaths and tracks',
        onPress: () => void setMapPaths(!paths),
      },
      {
        text: terrain3d ? '✓ 3D terrain' : '3D terrain',
        onPress: () => void setMapTerrain3d(!terrain3d),
      },
      { text: 'Cancel', style: 'cancel' as const },
    ]
  );
}

export function Map3dButton() {
  const { terrain3d } = useMapStyle();
  if (!hasMapboxToken()) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={terrain3d ? 'Turn off 3D terrain' : 'Turn on 3D terrain'}
      onPress={() => void setMapTerrain3d(!terrain3d)}
      style={({ pressed }) => [
        styles.fab,
        terrain3d && styles.fabActive,
        pressed && styles.pressed,
      ]}
    >
      <Text style={[styles.threeD, terrain3d && styles.threeDOn]}>3D</Text>
    </Pressable>
  );
}

export function MapLayersButton({ caption }: { caption?: string } = {}) {
  const { basemap, terrain3d, paths, topo } = useMapStyle();
  const active = basemap !== 'outdoors' || terrain3d || !paths || !topo;
  if (!hasMapboxToken()) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Map layers"
      onPress={openMapLayersMenu}
      style={({ pressed }) => [
        styles.fab,
        caption ? styles.fabCaptioned : null,
        active && styles.fabActive,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name="layers" size={22} color={active ? colors.accent : colors.text} />
      {caption ? <Text style={styles.caption}>{caption}</Text> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  fab: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabActive: { borderColor: colors.accent, backgroundColor: colors.accentSoft },
  /** Matches the labelled buttons on the main map. */
  fabCaptioned: { width: 56, height: 54, borderRadius: 16 },
  caption: {
    color: colors.textSoft,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '600',
    includeFontPadding: false,
  },
  pressed: { opacity: 0.75 },
  threeD: {
    ...type.label,
    color: colors.text,
    fontWeight: '800',
    letterSpacing: 0.3,
    includeFontPadding: false,
  },
  threeDOn: { color: colors.accent },
});
