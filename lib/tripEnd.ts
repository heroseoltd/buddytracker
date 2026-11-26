/**
 * End-of-trip summary helpers — leave / start-new flows.
 */

import {
  formatDuration,
  formatElevation,
  formatTripDistance,
  type TripSummary,
} from './tripSummary.ts';

export function formatEndTripSummary(summary: TripSummary): string {
  return [
    `Time on trip: ${formatDuration(summary.durationMs)}`,
    `Distance: ${formatTripDistance(summary.distanceWalkedM)}`,
    summary.elevationGainM != null
      ? `Ascent / descent: ${formatElevation(summary.elevationGainM)} / ${formatElevation(summary.elevationLossM)}`
      : null,
    summary.minAltitudeM != null && summary.maxAltitudeM != null
      ? `Altitude range: ${formatElevation(summary.minAltitudeM)} – ${formatElevation(summary.maxAltitudeM)}`
      : null,
    summary.avgSpeedKmh != null ? `Average pace: ${summary.avgSpeedKmh.toFixed(1)} km/h` : null,
    summary.furthestBuddyName != null && summary.furthestBuddyM != null
      ? `Furthest buddy: ${summary.furthestBuddyName} · ${formatTripDistance(summary.furthestBuddyM)}`
      : null,
    summary.pingCount >= 2
      ? `${summary.pingCount} track points`
      : 'Not enough GPS points for a full track',
  ]
    .filter(Boolean)
    .join('\n');
}

export function endTripTitle(summary: TripSummary): string {
  const dist = formatTripDistance(summary.distanceWalkedM);
  const time = formatDuration(summary.durationMs);
  if (summary.distanceWalkedM < 50 && summary.pingCount < 2) {
    return 'End trip?';
  }
  return `Trip summary · ${dist} · ${time}`;
}
