import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { formatDistance } from '@/lib/bearing';
import { formatLatLng } from '@/lib/navigate';
import { hasMapboxToken } from '@/lib/mapbox';
import { useMapStyle } from '@/lib/mapStyle';
import type { WeatherIconName } from '@/lib/weather';
import { colors, radius, space, type } from '@/lib/theme';
import { MapboxMap } from './MapboxMap';
import { RelativeMap, type PartyMapProps } from './RelativeMap';

/**
 * Mapbox outdoors tiles when EXPO_PUBLIC_MAPBOX_ACCESS_TOKEN is set;
 * otherwise the relative-position SVG stand-in (same pins / maths).
 */
export function PartyMap(props: PartyMapProps) {
  const mapStyle = useMapStyle();
  if (hasMapboxToken()) {
    return (
      <MapboxMap
        {...props}
        basemap={mapStyle.basemap}
        terrain3d={mapStyle.terrain3d}
        showPaths={mapStyle.paths}
        showTopo={mapStyle.topo}
      />
    );
  }
  return <RelativeMap {...props} />;
}

export function MapLegend({
  nearbyCount,
  furthestM,
  furthestName,
  lat,
  lng,
  weatherShort,
  weatherIcon,
  onPress,
}: {
  nearbyCount: number;
  furthestM?: number | null;
  furthestName?: string | null;
  lat?: number | null;
  lng?: number | null;
  /** Short weather text e.g. "12°". */
  weatherShort?: string | null;
  weatherIcon?: WeatherIconName | null;
  onPress?: () => void;
}) {
  const nearby =
    nearbyCount === 0
      ? 'Nobody nearby'
      : `${nearbyCount} nearby`;
  const line = [nearby, weatherShort].filter(Boolean).join(' · ');

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${line}. Show map details.`}
      onPress={onPress}
      disabled={!onPress}
      style={({ pressed }) => [styles.legend, pressed && onPress ? styles.legendPressed : null]}
    >
      {weatherIcon ? (
        <Ionicons name={weatherIcon} size={16} color={colors.text} />
      ) : null}
      <Text style={styles.legendText} numberOfLines={1}>
        {line}
      </Text>
      {onPress ? <Text style={styles.hint}>Details</Text> : null}
    </Pressable>
  );
}

/** Compact status for the Map tab header — sits to the right of the title. */
export function MapHeaderStatus({
  nearbyCount,
  partyLabel,
  weatherShort,
  weatherIcon,
  weatherAlertLevel,
  onPressDetails,
  onPressAlert,
}: {
  nearbyCount: number;
  /** Overrides the nearby/alone chip, e.g. "No trip" when idle. */
  partyLabel?: string | null;
  weatherShort?: string | null;
  weatherIcon?: WeatherIconName | null;
  weatherAlertLevel?: 'watch' | 'storm' | null;
  onPressDetails?: () => void;
  onPressAlert?: () => void;
}) {
  const nearby = partyLabel ?? (nearbyCount === 0 ? 'Alone' : `${nearbyCount} nearby`);
  const bits = [weatherShort, nearby].filter(Boolean).join(' · ');

  return (
    <View style={styles.headerStatus}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${bits}. Map details.`}
        onPress={onPressDetails}
        disabled={!onPressDetails}
        style={({ pressed }) => [styles.headerStatusMain, pressed && styles.legendPressed]}
      >
        {weatherIcon ? (
          <Ionicons name={weatherIcon} size={16} color={colors.textSoft} />
        ) : null}
        <Text style={styles.headerStatusText} numberOfLines={1}>
          {bits}
        </Text>
      </Pressable>
      {weatherAlertLevel && weatherAlertLevel !== 'none' ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Weather warning"
          onPress={onPressAlert}
          style={({ pressed }) => [styles.headerAlert, pressed && styles.legendPressed]}
        >
          <Ionicons
            name={weatherAlertLevel === 'storm' ? 'thunderstorm' : 'warning'}
            size={16}
            color={weatherAlertLevel === 'storm' ? colors.danger : colors.warn}
          />
        </Pressable>
      ) : null}
    </View>
  );
}

export function WeatherAlertChip({
  title,
  level,
  onPress,
}: {
  title: string;
  level: 'watch' | 'storm';
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.alertChip,
        level === 'storm' ? styles.alertStorm : styles.alertWatch,
        pressed && styles.legendPressed,
      ]}
    >
      <Ionicons
        name={level === 'storm' ? 'thunderstorm' : 'warning'}
        size={14}
        color={level === 'storm' ? colors.danger : colors.warn}
      />
      <Text
        style={[styles.alertText, level === 'storm' ? styles.alertTextStorm : null]}
        numberOfLines={1}
      >
        {title}
      </Text>
    </Pressable>
  );
}

/** Build the longer detail body for the legend tap sheet. */
export function mapLegendDetails(opts: {
  nearbyCount: number;
  furthestM?: number | null;
  furthestName?: string | null;
  lat?: number | null;
  lng?: number | null;
  weatherLine?: string | null;
  onTrip?: boolean;
}): string {
  const nearby = opts.onTrip === false
    ? 'Not on a trip'
    : opts.nearbyCount === 0
      ? 'Nobody within 500m'
      : `${opts.nearbyCount} ${opts.nearbyCount === 1 ? 'buddy' : 'buddies'} within 500m`;
  const furthest =
    opts.furthestM != null && opts.furthestName
      ? `Furthest: ${opts.furthestName} · ${formatDistance(opts.furthestM)}`
      : opts.furthestM != null
        ? `Furthest · ${formatDistance(opts.furthestM)}`
        : null;
  const coords =
    opts.lat != null && opts.lng != null ? formatLatLng(opts.lat, opts.lng) : null;
  return [nearby, furthest, coords, opts.weatherLine].filter(Boolean).join('\n');
}

export type { PartyMapProps };

const styles = StyleSheet.create({
  headerStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    flexShrink: 1,
    minWidth: 0,
  },
  headerStatusMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
  },
  headerStatusText: {
    color: colors.textSoft,
    ...type.label,
    flexShrink: 1,
    includeFontPadding: false,
  },
  headerAlert: {
    paddingHorizontal: 2,
    paddingVertical: 2,
  },
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    backgroundColor: colors.surfaceRaised,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.md,
    minHeight: 36,
    alignSelf: 'center',
    maxWidth: '92%',
  },
  legendPressed: { opacity: 0.85 },
  legendText: {
    color: colors.text,
    ...type.label,
    flexShrink: 1,
    includeFontPadding: false,
  },
  hint: { color: colors.textFaint, ...type.caption, includeFontPadding: false },
  alertChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    minHeight: 32,
    alignSelf: 'center',
    maxWidth: '92%',
    borderWidth: 1,
  },
  alertWatch: {
    backgroundColor: colors.warnSoft,
    borderColor: colors.warn,
  },
  alertStorm: {
    backgroundColor: colors.dangerSoft,
    borderColor: colors.danger,
  },
  alertText: {
    color: colors.warn,
    ...type.caption,
    flexShrink: 1,
    includeFontPadding: false,
  },
  alertTextStorm: { color: colors.danger },
});
