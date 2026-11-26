/**
 * Register an Expo push token with Supabase for SOS + chat.
 * Safe to call when Supabase is not configured — it no-ops.
 */

import { AppState, Platform } from 'react-native';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import Constants from 'expo-constants';
import { router } from 'expo-router';

import { isChatFocused } from '@/lib/chatFocus';
import { getQuietChat } from '@/lib/preferences';
import { hasSupabaseConfig, registerPushToken } from '@/lib/supabase';

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const type = notification.request.content.data?.type;
    const appActive = AppState.currentState === 'active';
    const hideChatBanner =
      type === 'chat' && appActive && (isChatFocused() || getQuietChat());
    return {
      shouldShowBanner: !hideChatBanner,
      shouldShowList: true,
      shouldPlaySound: !hideChatBanner,
      shouldSetBadge: true,
    };
  },
});

async function ensureAndroidChannels(): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('sos', {
    name: 'SOS alerts',
    importance: Notifications.AndroidImportance.MAX,
    vibrationPattern: [0, 250, 250, 250],
    lightColor: '#E11D48',
    bypassDnd: true,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync('chat', {
    name: 'Trip chat',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 180],
    lightColor: '#3D8BFD',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
  await Notifications.setNotificationChannelAsync('nav', {
    name: 'Route guidance',
    importance: Notifications.AndroidImportance.HIGH,
    vibrationPattern: [0, 200, 120, 200],
    lightColor: '#D9A02B',
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
  });
}

function openFromNotification(response: Notifications.NotificationResponse): void {
  const type = response.notification.request.content.data?.type;
  if (type === 'chat') {
    router.push('/(tabs)/chat');
    return;
  }
  if (type === 'sos') {
    router.push('/(tabs)/profile');
    return;
  }
  if (type === 'nav') {
    router.push('/(tabs)/map');
  }
}

/** Tap a notification → Chat or Profile. Call once from the root layout. */
export function startNotificationRouting(): () => void {
  const sub = Notifications.addNotificationResponseReceivedListener(openFromNotification);
  try {
    const last = Notifications.getLastNotificationResponse();
    if (last) openFromNotification(last);
  } catch {
    // Emitter not available (web / Expo Go).
  }
  return () => sub.remove();
}

export async function registerForPushNotifications(): Promise<string | null> {
  if (!hasSupabaseConfig()) return null;
  if (Platform.OS === 'web') return null;
  if (!Device.isDevice) return null;

  await ensureAndroidChannels();

  const { status: existing } = await Notifications.getPermissionsAsync();
  let finalStatus = existing;
  if (existing !== 'granted') {
    const { status } = await Notifications.requestPermissionsAsync({
      ios: {
        allowAlert: true,
        allowBadge: true,
        allowSound: true,
        allowCriticalAlerts: false,
      },
    });
    finalStatus = status;
  }
  if (finalStatus !== 'granted') return null;

  const projectId =
    Constants.easConfig?.projectId ?? Constants.expoConfig?.extra?.eas?.projectId;
  const token = (
    await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)
  ).data;

  await registerPushToken(token);
  return token;
}
