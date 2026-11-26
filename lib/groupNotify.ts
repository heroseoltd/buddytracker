/**
 * A local notification when the group needs a look: someone has dropped off
 * the map, fallen behind, left the route or stopped. Raised by this phone
 * from positions it already has; nothing is sent anywhere.
 */

import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';

const CHANNEL = 'group';

async function ensureChannel(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Group check',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 250, 150, 250],
    lightColor: '#D9A02B',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

export async function notifyGroup(body: string): Promise<void> {
  if (Platform.OS === 'web') return;
  try {
    await ensureChannel();
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Check on your group',
        body,
        sound: true,
        data: { type: 'group' },
        ...(Platform.OS === 'android' ? { channelId: CHANNEL } : {}),
      },
      trigger: null,
    });
  } catch {
    // A missed nudge must never break the map.
  }
}
