import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router/tabs';

import { usePartyInvites } from '@/hooks/usePartyInvites';
import { useSOS } from '@/hooks/useSOS';
import { useChat } from '@/hooks/useChat';
import { colors } from '@/lib/theme';

export default function TabsLayout() {
  const { active } = useSOS();
  const { incoming } = usePartyInvites();
  const { unreadCount } = useChat();
  const badge = active ? '!' : incoming.length > 0 ? String(incoming.length) : undefined;
  const chatBadge = unreadCount > 0 ? (unreadCount > 9 ? '9+' : String(unreadCount)) : undefined;

  return (
    <Tabs
      screenOptions={{
        headerStyle: { backgroundColor: colors.ground },
        headerTintColor: colors.text,
        headerShadowVisible: false,
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.line },
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textFaint,
        sceneStyle: { backgroundColor: colors.ground },
      }}
    >
      <Tabs.Screen
        name="map"
        options={{
          title: 'Map',
          headerTitleAlign: 'left',
          tabBarIcon: ({ color, size }) => <Ionicons name="map" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="buddies"
        options={{
          title: 'Buddies',
          tabBarIcon: ({ color, size }) => <Ionicons name="people" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="chat"
        options={{
          title: 'Chat',
          tabBarBadge: chatBadge,
          tabBarBadgeStyle: { backgroundColor: colors.accent, color: '#fff' },
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="chatbubble-ellipses" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="trip"
        options={{
          title: 'Trip',
          tabBarIcon: ({ color, size }) => (
            <Ionicons name="trail-sign" size={size} color={color} />
          ),
        }}
      />
      <Tabs.Screen
        name="profile"
        options={{
          title: 'Profile',
          tabBarBadge: badge,
          tabBarBadgeStyle: {
            backgroundColor: active ? colors.danger : colors.accent,
            color: '#fff',
          },
          tabBarIcon: ({ color, size }) => <Ionicons name="person" size={size} color={color} />,
        }}
      />
      <Tabs.Screen
        name="alerts"
        options={{
          href: null,
          title: 'Alerts',
        }}
      />
    </Tabs>
  );
}
