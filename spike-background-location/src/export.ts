import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as Device from 'expo-device';
import { Platform } from 'react-native';

import { analyse, GAP_THRESHOLD_MS } from './analysis';
import { TRACKING_CONFIG } from './config';
import { readEvents, readFixes } from './db';
import { getBatteryOptimizationEnabled } from './tracking';

/**
 * Writes the whole log to JSON and opens the share sheet.
 *
 * The export is the actual deliverable of a walk — the dashboard is only there
 * so the tester can see whether the run is worth finishing. Config and device
 * details ride along so a result is never orphaned from the setup that produced
 * it.
 */
export async function exportLog(): Promise<string> {
  const [fixes, events, batteryOptimization] = await Promise.all([
    readFixes(),
    readEvents(),
    getBatteryOptimizationEnabled(),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    platform: Platform.OS,
    platformVersion: String(Platform.Version),
    device: {
      brand: Device.brand,
      manufacturer: Device.manufacturer,
      modelName: Device.modelName,
      osName: Device.osName,
      osVersion: Device.osVersion,
      isPhysicalDevice: Device.isDevice,
    },
    androidBatteryOptimizationEnabled: batteryOptimization,
    gapThresholdMs: GAP_THRESHOLD_MS,
    trackingConfig: TRACKING_CONFIG,
    summary: analyse(fixes),
    events,
    fixes,
  };

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const file = new File(Paths.cache, `bt-spike-${Platform.OS}-${stamp}.json`);
  file.create({ overwrite: true });
  file.write(JSON.stringify(payload, null, 2));

  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, {
      mimeType: 'application/json',
      dialogTitle: 'Export background location log',
      UTI: 'public.json',
    });
  }

  return file.uri;
}
