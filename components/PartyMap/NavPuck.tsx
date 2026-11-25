import { View } from 'react-native';
import Svg, { Circle, G, Path } from 'react-native-svg';

import { colors } from '@/lib/theme';

/** Square canvas so a yawed chevron is not clipped by the MarkerView. */
const SIZE = 80;
const CX = SIZE / 2;
const CY = SIZE / 2;

/**
 * Heading-aware "you are here" chevron for 3D / nav.
 * MarkerViews stay screen-upright; yaw in SVG only, around the GPS dot.
 */
export function NavPuck({
  headingDeg,
  mapBearingDeg,
  sos = false,
}: {
  headingDeg: number | null;
  mapBearingDeg: number;
  cameraPitchDeg?: number;
  sos?: boolean;
}) {
  const rot =
    headingDeg != null && Number.isFinite(headingDeg) && Number.isFinite(mapBearingDeg)
      ? (((headingDeg - mapBearingDeg) % 360) + 360) % 360
      : null;

  return (
    <View
      accessible
      accessibilityLabel="Your direction"
      collapsable={false}
      style={{ width: SIZE, height: SIZE, overflow: 'visible' }}
    >
      <Svg width={SIZE} height={SIZE} overflow="visible">
        {rot != null && Number.isFinite(rot) ? (
          <G transform={`rotate(${rot} ${CX} ${CY})`}>
            <Path d="M40 8 L56 38 L40 30 L24 38 Z" fill="rgba(59,130,246,0.34)" />
            <Path d="M40 14 L50 35 L40 29 L30 35 Z" fill={colors.accent} />
          </G>
        ) : null}
        <Circle
          cx={CX}
          cy={CY}
          r={sos ? 7 : 5.5}
          fill={colors.accent}
          stroke={sos ? colors.danger : '#F5F7FA'}
          strokeWidth={sos ? 2.5 : 2}
        />
      </Svg>
    </View>
  );
}
