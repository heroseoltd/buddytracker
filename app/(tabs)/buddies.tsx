import { FlatList, StyleSheet, Text, View } from 'react-native';

import { BuddyRow } from '@/components/BuddyRow';
import { usePartyPositions } from '@/hooks/usePartyPositions';
import { useParty } from '@/hooks/useParty';
import { colors, space, type } from '@/lib/theme';

export default function BuddiesScreen() {
  const { buddies } = usePartyPositions();
  const { memberships, self } = useParty();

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
        <Text style={styles.caption}>Sorted by distance — nearest first</Text>
      }
      ListEmptyComponent={
        <View style={styles.empty}>
          <Text style={styles.emptyTitle}>Nobody sharing yet</Text>
          <Text style={styles.emptyBody}>
            Buddies appear here once they join the trip and start sharing.
          </Text>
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
});
