import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Circle, G, Line, Path, Text as SvgText } from 'react-native-svg';

import {
  INSPECT_HEADING_STEP,
  INSPECT_PITCH_MAX,
  INSPECT_PITCH_MIN,
  INSPECT_PITCH_STEP,
} from '@/lib/mapStyle';
import { colors } from '@/lib/theme';

const BALL = 120;
const COLLAPSED = 48;

/** Collapsible heading-indicator + orbit/tilt/zoom for inspect 3D. */
export function InspectCameraPad({
  headingDeg = 0,
  pitch,
  zoom,
  zoomMin,
  zoomMax,
  onRotate,
  onPitch,
  onZoom,
  onResetNorth,
}: {
  headingDeg?: number;
  pitch: number;
  zoom: number;
  zoomMin: number;
  zoomMax: number;
  onRotate: (deltaDeg: number) => void;
  onPitch: (deltaDeg: number) => void;
  onZoom?: (delta: number) => void;
  onResetNorth?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const heading = Number.isFinite(headingDeg)
    ? ((headingDeg % 360) + 360) % 360
    : 0;
  const flatter = pitch <= INSPECT_PITCH_MIN + 0.5;
  const steeper = pitch >= INSPECT_PITCH_MAX - 0.5;
  const zoomInMax = zoom >= zoomMax - 0.05;
  const zoomOutMin = zoom <= zoomMin + 0.05;

  if (!open) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Open 3D camera controls"
        onPress={() => setOpen(true)}
        style={({ pressed }) => [styles.collapsed, pressed && styles.pressed]}
      >
        <Svg width={COLLAPSED} height={COLLAPSED}>
          <Circle
            cx={24}
            cy={24}
            r={22}
            fill={colors.surfaceRaised}
            stroke={colors.line}
            strokeWidth={1.5}
          />
          <G transform={`rotate(${-heading} 24 24)`}>
            <Path d="M24 5 L28 18 L24 15 L20 18 Z" fill={colors.accent} />
            <Line x1={24} y1={18} x2={24} y2={38} stroke={colors.textSoft} strokeWidth={1.5} />
          </G>
          <Circle cx={24} cy={24} r={3} fill={colors.text} />
        </Svg>
      </Pressable>
    );
  }

  return (
    <View style={styles.row}>
      <View style={styles.ball}>
        <Svg width={BALL} height={BALL} style={StyleSheet.absoluteFill} pointerEvents="none">
          <Circle
            cx={BALL / 2}
            cy={BALL / 2}
            r={BALL / 2 - 1.5}
            fill={colors.surfaceRaised}
            stroke={colors.line}
            strokeWidth={1.5}
          />
          <G transform={`rotate(${-heading} ${BALL / 2} ${BALL / 2})`}>
            <SvgText
              x={BALL / 2}
              y={22}
              fill={colors.accent}
              fontSize={13}
              fontWeight="700"
              textAnchor="middle"
            >
              N
            </SvgText>
            <Line
              x1={BALL / 2}
              y1={26}
              x2={BALL / 2}
              y2={BALL - 18}
              stroke={colors.line}
              strokeWidth={1}
            />
            <SvgText
              x={BALL / 2}
              y={BALL - 8}
              fill={colors.textFaint}
              fontSize={10}
              textAnchor="middle"
            >
              S
            </SvgText>
          </G>
          <Path d="M60 8 L64 16 L56 16 Z" fill={colors.text} />
        </Svg>

        <Quad
          style={styles.north}
          icon="chevron-up"
          label="Tilt steeper"
          disabled={steeper}
          onPress={() => onPitch(INSPECT_PITCH_STEP)}
        />
        <Quad
          style={styles.south}
          icon="chevron-down"
          label="Tilt flatter"
          disabled={flatter}
          onPress={() => onPitch(-INSPECT_PITCH_STEP)}
        />
        <Quad
          style={styles.west}
          icon="chevron-back"
          label="Rotate view left"
          onPress={() => onRotate(-INSPECT_HEADING_STEP)}
        />
        <Quad
          style={styles.east}
          icon="chevron-forward"
          label="Rotate view right"
          onPress={() => onRotate(INSPECT_HEADING_STEP)}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hide camera controls. Long press for north-up"
          onPress={() => setOpen(false)}
          onLongPress={onResetNorth}
          style={({ pressed }) => [styles.hub, pressed && styles.pressed]}
        >
          <Text style={styles.hubText}>N</Text>
        </Pressable>
      </View>

      {onZoom ? (
        <View style={styles.zoomCol}>
          <Quad
            icon="add"
            label="Zoom in"
            disabled={zoomInMax}
            onPress={() => onZoom(0.7)}
            style={styles.zoomChip}
          />
          <Quad
            icon="remove"
            label="Zoom out"
            disabled={zoomOutMin}
            onPress={() => onZoom(-0.7)}
            style={styles.zoomChip}
          />
        </View>
      ) : null}
    </View>
  );
}

function Quad({
  icon,
  label,
  onPress,
  disabled,
  style,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  style?: object;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.quad,
        style,
        disabled && styles.disabled,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons name={icon} size={18} color={colors.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  collapsed: {
    width: COLLAPSED,
    height: COLLAPSED,
    borderRadius: COLLAPSED / 2,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  ball: {
    width: BALL,
    height: BALL,
  },
  quad: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(11,15,20,0.35)',
  },
  north: { position: 'absolute', top: 6, left: (BALL - 36) / 2 },
  south: { position: 'absolute', bottom: 6, left: (BALL - 36) / 2 },
  west: { position: 'absolute', left: 6, top: (BALL - 36) / 2 },
  east: { position: 'absolute', right: 6, top: (BALL - 36) / 2 },
  hub: {
    position: 'absolute',
    top: (BALL - 40) / 2,
    left: (BALL - 40) / 2,
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.accentSoft,
    borderWidth: 1,
    borderColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hubText: {
    color: colors.accent,
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  zoomCol: { gap: 8, paddingTop: 8 },
  zoomChip: {
    backgroundColor: colors.surfaceRaised,
    borderWidth: 1,
    borderColor: colors.line,
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  disabled: { opacity: 0.35 },
  pressed: { opacity: 0.7 },
});
