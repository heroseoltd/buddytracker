import { Image, View, StyleSheet } from 'react-native';
import Svg, { Circle, Path, Polygon, Rect } from 'react-native-svg';

import { colors, markerColors } from '@/lib/theme';
import type { MarkerType } from '@/types/party';

type Props = {
  type: MarkerType;
  size?: number;
  /** When set, show the photo instead of the category glyph. */
  imageUrl?: string | null;
};

/**
 * Category glyph or custom photo for map pins — readable at ~24px.
 */
export function MarkerIcon({ type, size = 28, imageUrl }: Props) {
  const fill = markerColors[type];
  const glyph = size * 0.55;

  if (imageUrl) {
    return (
      <View
        style={[
          styles.badge,
          {
            width: size,
            height: size,
            backgroundColor: colors.ground,
            overflow: 'hidden',
          },
        ]}
      >
        <Image source={{ uri: imageUrl }} style={{ width: size, height: size }} />
      </View>
    );
  }

  return (
    <View style={[styles.badge, { width: size, height: size, backgroundColor: fill }]}>
      <Svg width={glyph} height={glyph} viewBox="0 0 24 24">
        {type === 'hazard' ? <Polygon points="12,3 22,21 2,21" fill={colors.ground} /> : null}
        {type === 'water' ? (
          <Path
            d="M12 3 C12 3 5 11 5 15.5 A7 7 0 0 0 19 15.5 C19 11 12 3 12 3 Z"
            fill={colors.ground}
          />
        ) : null}
        {type === 'camp' ? (
          <Path d="M12 4 L21 20 H3 Z M9 20 L12 12 L15 20" fill={colors.ground} />
        ) : null}
        {type === 'viewpoint' ? (
          <>
            <Circle cx="12" cy="12" r="7" fill="none" stroke={colors.ground} strokeWidth="2.5" />
            <Circle cx="12" cy="12" r="3" fill={colors.ground} />
          </>
        ) : null}
        {type === 'meet_here' ? (
          <>
            <Circle cx="12" cy="10" r="4" fill={colors.ground} />
            <Path d="M12 14 L12 21" stroke={colors.ground} strokeWidth="2.5" strokeLinecap="round" />
          </>
        ) : null}
        {type === 'cars' ? (
          <Path
            d="M5 14 L7 9 H17 L19 14 V18 H17 V16 H7 V18 H5 Z M8 15.5 A1.5 1.5 0 1 0 8 12.5 A1.5 1.5 0 0 0 8 15.5 Z M16 15.5 A1.5 1.5 0 1 0 16 12.5 A1.5 1.5 0 0 0 16 15.5 Z"
            fill={colors.ground}
          />
        ) : null}
        {type === 'summit' ? (
          <Polygon points="12,4 20,20 4,20" fill={colors.ground} />
        ) : null}
        {type === 'bail_out' ? (
          <>
            <Rect x="4" y="4" width="16" height="16" rx="2" fill="none" stroke={colors.ground} strokeWidth="2.5" />
            <Path d="M8 12 H16 M13 9 L16 12 L13 15" stroke={colors.ground} strokeWidth="2.5" fill="none" strokeLinecap="round" />
          </>
        ) : null}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    borderRadius: 8,
    borderWidth: 2,
    borderColor: colors.ground,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
