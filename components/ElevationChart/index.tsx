import { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import type { ElevationProfilePoint } from '@/lib/gpx';
import { formatDistance } from '@/lib/bearing';
import { colors, space, type } from '@/lib/theme';

/**
 * Keep ridges: each bucket contributes its min and max in distance order.
 * Uniform sampling of 80 points is what made hills look flat.
 */
function downsampleMinMax(
  points: ElevationProfilePoint[],
  maxPoints: number
): ElevationProfilePoint[] {
  if (points.length <= maxPoints) return points;
  const columns = Math.max(2, Math.floor(maxPoints / 2));
  const out: ElevationProfilePoint[] = [points[0]!];
  const inner = points.length - 2;
  if (inner <= 0) {
    out.push(points[points.length - 1]!);
    return out;
  }
  const bucket = inner / columns;
  for (let c = 0; c < columns; c++) {
    const start = 1 + Math.floor(c * bucket);
    const end = Math.max(start + 1, 1 + Math.floor((c + 1) * bucket));
    let minP = points[start]!;
    let maxP = points[start]!;
    for (let i = start; i < end && i < points.length - 1; i++) {
      const p = points[i]!;
      if (p.elevM < minP.elevM) minP = p;
      if (p.elevM > maxP.elevM) maxP = p;
    }
    if (minP.distM === maxP.distM && minP.elevM === maxP.elevM) {
      out.push(minP);
    } else if (minP.distM <= maxP.distM) {
      out.push(minP, maxP);
    } else {
      out.push(maxP, minP);
    }
  }
  out.push(points[points.length - 1]!);
  return out;
}

function elevAtDistance(points: ElevationProfilePoint[], dist: number): number | null {
  if (points.length === 0) return null;
  if (dist <= points[0]!.distM) return points[0]!.elevM;
  for (let i = 1; i < points.length; i++) {
    const b = points[i]!;
    if (b.distM >= dist) {
      const a = points[i - 1]!;
      const span = b.distM - a.distM;
      const t = span <= 0 ? 0 : (dist - a.distM) / span;
      return a.elevM + t * (b.elevM - a.elevM);
    }
  }
  return points[points.length - 1]!.elevM;
}

function toLinePath(
  points: ElevationProfilePoint[],
  xOf: (d: number) => number,
  yOf: (e: number) => number
): string {
  return points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${xOf(p.distM).toFixed(1)} ${yOf(p.elevM).toFixed(1)}`)
    .join(' ');
}

function toAreaPath(
  points: ElevationProfilePoint[],
  xOf: (d: number) => number,
  yOf: (e: number) => number,
  baselineY: number
): string {
  if (points.length === 0) return '';
  const line = toLinePath(points, xOf, yOf);
  const last = points[points.length - 1]!;
  const first = points[0]!;
  return `${line} L${xOf(last.distM).toFixed(1)} ${baselineY.toFixed(1)} L${xOf(first.distM).toFixed(1)} ${baselineY.toFixed(1)} Z`;
}

export function ElevationChart({
  planned,
  recorded = [],
  width,
  height = 92,
  emptyText = 'No elevation for this route yet',
  detailed = false,
  cursorDistM = null,
}: {
  planned: ElevationProfilePoint[];
  recorded?: ElevationProfilePoint[];
  width: number;
  height?: number;
  emptyText?: string;
  /** Follow-route: axes, fill, peak-preserving samples, you-are-here. */
  detailed?: boolean;
  cursorDistM?: number | null;
}) {
  const padLeft = detailed ? 36 : 0;
  const padRight = detailed ? 8 : 0;
  const padTop = detailed ? 6 : 8;
  const padBottom = detailed ? 18 : 8;
  const plotW = Math.max(8, width - padLeft - padRight);
  const plotH = Math.max(8, height - padTop - padBottom);
  const sampleCap = detailed ? Math.max(120, Math.round(plotW / 1.6)) : 80;

  const plan = useMemo(() => downsampleMinMax(planned, sampleCap), [planned, sampleCap]);
  const rec = useMemo(() => downsampleMinMax(recorded, sampleCap), [recorded, sampleCap]);

  const stats = useMemo(() => {
    const all = [...plan, ...rec];
    if (all.length === 0) {
      return {
        minDist: 0,
        spanDist: 1,
        minElev: 0,
        spanElev: 1,
        dataMin: 0,
        dataMax: 0,
      };
    }
    const dists = all.map((p) => p.distM);
    const elevs = all.map((p) => p.elevM);
    const minD = Math.min(...dists);
    const maxD = Math.max(...dists);
    const minE = Math.min(...elevs);
    const maxE = Math.max(...elevs);
    const pad = Math.max(6, (maxE - minE) * 0.08);
    return {
      minDist: minD,
      spanDist: Math.max(1, maxD - minD),
      minElev: minE - pad,
      spanElev: Math.max(1, maxE - minE + pad * 2),
      dataMin: minE,
      dataMax: maxE,
    };
  }, [plan, rec]);

  const xOf = (d: number) =>
    padLeft + ((d - stats.minDist) / stats.spanDist) * plotW;
  const yOf = (e: number) =>
    padTop + (1 - (e - stats.minElev) / stats.spanElev) * plotH;
  const baselineY = padTop + plotH;

  const planPath = toLinePath(plan, xOf, yOf);
  const recPath = toLinePath(rec, xOf, yOf);
  const fillPath = detailed && plan.length > 1 ? toAreaPath(plan, xOf, yOf, baselineY) : '';

  const cursor =
    detailed && cursorDistM != null && Number.isFinite(cursorDistM) && plan.length > 0
      ? (() => {
          const d = Math.min(
            stats.minDist + stats.spanDist,
            Math.max(stats.minDist, cursorDistM)
          );
          const elev = elevAtDistance(plan, d);
          if (elev == null) return null;
          return { x: xOf(d), y: yOf(elev) };
        })()
      : null;

  const distTicks = useMemo(() => {
    if (!detailed || stats.spanDist <= 1) return [];
    const count = plotW > 260 ? 5 : 3;
    const ticks: { dist: number; label: string }[] = [];
    for (let i = 0; i < count; i++) {
      const dist = stats.minDist + (stats.spanDist * i) / (count - 1);
      ticks.push({ dist, label: formatDistance(dist) });
    }
    return ticks;
  }, [detailed, plotW, stats.minDist, stats.spanDist]);

  const elevTicks = useMemo(() => {
    if (!detailed) return [];
    return [stats.dataMax, (stats.dataMin + stats.dataMax) / 2, stats.dataMin];
  }, [detailed, stats.dataMin, stats.dataMax]);

  if (plan.length === 0 && rec.length === 0) {
    return (
      <View style={[styles.chartEmpty, { height }]}>
        <Text style={styles.chartEmptyText}>{emptyText}</Text>
      </View>
    );
  }

  return (
    <View>
      <View style={styles.legend}>
        {plan.length > 0 ? (
          <View style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: colors.routeFollow }]} />
            <Text style={styles.legendText}>Planned</Text>
          </View>
        ) : null}
        {rec.length > 0 ? (
          <View style={styles.legendItem}>
            <View style={[styles.swatch, { backgroundColor: colors.accent }]} />
            <Text style={styles.legendText}>Recorded</Text>
          </View>
        ) : null}
        {detailed ? (
          <Text style={styles.legendText}>
            {Math.round(stats.dataMin)}–{Math.round(stats.dataMax)} m
          </Text>
        ) : null}
      </View>
      <Svg width={width} height={height}>
        {elevTicks.map((elev, i) => (
          <Line
            key={`h-${i}`}
            x1={padLeft}
            y1={yOf(elev)}
            x2={width - padRight}
            y2={yOf(elev)}
            stroke={colors.line}
            strokeWidth={1}
            strokeDasharray={i === 1 ? '4 4' : undefined}
          />
        ))}
        {!detailed ? (
          <Line
            x1={0}
            y1={height / 2}
            x2={width}
            y2={height / 2}
            stroke={colors.line}
            strokeWidth={1}
          />
        ) : null}
        {fillPath ? (
          <Path d={fillPath} fill={colors.routeFollow} fillOpacity={0.22} stroke="none" />
        ) : null}
        {planPath ? (
          <Path
            d={planPath}
            stroke={colors.routeFollow}
            strokeWidth={detailed ? 2.2 : 2.5}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
        {recPath ? (
          <Path
            d={recPath}
            stroke={colors.accent}
            strokeWidth={detailed ? 2.4 : 3}
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}
        {cursor ? (
          <>
            <Line
              x1={cursor.x}
              y1={padTop}
              x2={cursor.x}
              y2={baselineY}
              stroke={colors.text}
              strokeWidth={1.5}
              strokeDasharray="3 3"
              strokeOpacity={0.7}
            />
            <Circle
              cx={cursor.x}
              cy={cursor.y}
              r={5}
              fill={colors.accent}
              stroke={colors.text}
              strokeWidth={1.5}
            />
          </>
        ) : null}
        {detailed
          ? elevTicks.map((elev, i) => (
              <SvgText
                key={`el-${i}`}
                x={padLeft - 4}
                y={yOf(elev) + 3}
                fill={colors.textFaint}
                fontSize={10}
                textAnchor="end"
              >
                {`${Math.round(elev)}`}
              </SvgText>
            ))
          : null}
        {detailed
          ? distTicks.map((tick, i) => (
              <SvgText
                key={`d-${i}`}
                x={xOf(tick.dist)}
                y={height - 2}
                fill={colors.textFaint}
                fontSize={10}
                textAnchor={i === 0 ? 'start' : i === distTicks.length - 1 ? 'end' : 'middle'}
              >
                {tick.label}
              </SvgText>
            ))
          : null}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  chartEmpty: { alignItems: 'center', justifyContent: 'center' },
  chartEmptyText: { color: colors.textFaint, ...type.caption },
  legend: { flexDirection: 'row', gap: space.md, justifyContent: 'center', flexWrap: 'wrap' },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  swatch: { width: 14, height: 3, borderRadius: 2 },
  legendText: { color: colors.textSoft, ...type.caption, includeFontPadding: false },
});
