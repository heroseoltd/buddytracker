import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';

import { BuddyRow } from '@/components/BuddyRow';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { useParty } from '@/hooks/useParty';
import { colors, radius, space, type } from '@/lib/theme';

export default function BuddiesScreen() {
  const router = useRouter();
  const { buddies } = usePartyPositions();
  const { memberships, self, onTrip } = useParty();

  // Paused members are filtered out of `buddies` entirely, so the count is
  // surfaced separately — otherwise they would just silently vanish.
  const hidden = memberships.filter(
    (m) => m.userId !== self?.userId && m.leftAt == null && !m.isSharing
  ).length;

  return (
    <FlatList
      data={buddies}
      keyExtractor={(b) => b.membership.userId}
      contentContainerStyle={styles.content}
      renderItem={({ item }) => <BuddyRow buddy={item} />}
      ListHeaderComponent={
        onTrip ? (
          <Text style={styles.caption}>Sorted by distance — nearest first</Text>
        ) : null
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>{onTrip ? 'Nobody sharing yet' : 'Not on a trip'}</Text>
          <Text style={styles.emptyBody}>
            {onTrip
              ? 'Buddies appear here once they join the trip and start sharing.'
              : 'Start or join a trip to see other people’s distance, bearing and altitude.'}
          </Text>
          {!onTrip ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => router.replace('/onboarding')}
              style={styles.cta}
            >
              <Text style={styles.ctaText}>Start or join</Text>
            </Pressable>
          ) : null}
        </View>
      }
      ListFooterComponent={
        hidden > 0 ? (
          <Text style={styles.caption}>
            {hidden} {hidden === 1 ? 'member has' : 'members have'} paused sharing
          </Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  content: { padding: space.lg, gap: space.sm },
  caption: { color: colors.textFaint, ...type.caption, marginBottom: space.xs },
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxl },
  emptyTitle: { color: colors.text, ...type.heading },
  emptyBody: { color: colors.textFaint, ...type.body, textAlign: 'center' },
  cta: {
    marginTop: space.md,
    backgroundColor: colors.accent,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: space.md,
  },
  ctaText: { color: colors.ground, ...type.label },
});
