import Ionicons from '@expo/vector-icons/Ionicons';
import { Alert, Pressable, StyleSheet, Text } from 'react-native';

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

const BASEMAPS: MapBasemap[] = ['outdoors', 'satellite', 'hybrid'];

export function openMapLayersMenu() {
  const { basemap, terrain3d, paths, topo } = getMapStyle();

  Alert.alert(
    'Map layers',
    'Trailmates is our hiking map — woods, contours, dotted paths. Topo adds contours on satellite. 3D uses more battery.',
    [
      ...BASEMAPS.map((id) => ({
        text: id === basemap ? `${BASEMAP_LABEL[id]} · on` : BASEMAP_LABEL[id],
        onPress: () => void setMapBasemap(id),
      })),
      {
        text: topo ? 'Topo · on' : 'Topo · off',
        onPress: () => void setMapTopo(!topo),
      },
      {
        text: paths ? 'Footpaths · on' : 'Footpaths · off',
        onPress: () => void setMapPaths(!paths),
      },
      {
        text: terrain3d ? '3D terrain · on' : '3D terrain · off',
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

export function MapLayersButton() {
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
        active && styles.fabActive,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name="layers" size={22} color={active ? colors.accent : colors.text} />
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
