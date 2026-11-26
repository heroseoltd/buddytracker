import Svg, { Circle, Path } from 'react-native-svg';

import { brandColors } from '@/lib/brand';

type Props = {
  size?: number;
};

/** Wordmark companion — two pins on a trail (matches the app icon). */
export function BrandMark({ size = 72 }: Props) {
  return (
    <Svg width={size} height={size} viewBox="0 0 128 128" accessibilityLabel="Trailmates">
      <Path
        d="M28 40 C 48 28, 58 52, 72 64 C 86 76, 96 88, 108 78"
        stroke={brandColors.path}
        strokeWidth={7}
        strokeLinecap="round"
        fill="none"
      />
      {/* Teal pin */}
      <Path
        d="M36 22 C 28 22, 22 28, 22 36 C 22 48, 36 62, 36 62 C 36 62, 50 48, 50 36 C 50 28, 44 22, 36 22 Z"
        fill={brandColors.teal}
      />
      <Circle cx={36} cy={35} r={5} fill={brandColors.night} />
      {/* Blue pin */}
      <Path
        d="M100 58 C 92 58, 86 64, 86 72 C 86 84, 100 98, 100 98 C 100 98, 114 84, 114 72 C 114 64, 108 58, 100 58 Z"
        fill={brandColors.sky}
      />
      <Circle cx={100} cy={71} r={5} fill={brandColors.night} />
    </Svg>
  );
}
