/**
 * Local wrong-turn ping while following a GPX. Not a safety-critical alert.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

import { formatCueDistance } from '@/lib/gpxNav';

const CHANNEL = 'nav';

export async function ensureNavAlertChannel(): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync(CHANNEL, {
        name: 'Route guidance',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 200, 120, 200],
        lightColor: '#D9A02B',
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
      });
    }
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') {
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: true, allowSound: true },
      });
    }
  } catch {
    /* ignore */
  }
}

export async function notifyWrongTurn(offCourseM: number): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await ensureNavAlertChannel();
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Off route',
        body: `You're ${formatCueDistance(offCourseM)} off the planned line.`,
        sound: true,
        data: { type: 'nav' },
        ...(Platform.OS === 'android' ? { channelId: CHANNEL } : {}),
      },
      trigger: null,
    });
  } catch {
    /* ignore */
  }
}
