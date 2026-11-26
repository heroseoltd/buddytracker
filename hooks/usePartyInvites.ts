import { useMemo } from 'react';
import { useRouter } from 'expo-router';

import { useStore } from '@/hooks/useParty';
import { respondToPartyInvite } from '@/lib/partyInvites';
import { enterLiveParty, getState, isLiveParty, leaveParty } from '@/lib/store';
import { ensureAnonSession } from '@/lib/supabase';
import { showDialog } from '@/lib/dialog';
import { getMyNameSync } from '@/lib/myName';

export function usePartyInvites() {
  const state = useStore();
  const router = useRouter();

  return useMemo(() => {
    const selfId = state.selfId;
    const incoming = state.partyInvites.filter(
      (i) => i.status === 'pending' && i.inviteeId === selfId && i.expiresAt > Date.now()
    );
    const outgoing = state.partyInvites.filter(
      (i) => i.status === 'pending' && i.inviterId === selfId && i.expiresAt > Date.now()
    );

    const accept = async (inviteId: string) => {
      const invite = state.partyInvites.find((i) => i.id === inviteId);
      const result = await respondToPartyInvite(inviteId, true);
      if (result.status !== 'accepted') {
        showDialog(
          'Invite',
          result.status === 'error'
            ? result.message ?? 'Could not accept'
            : `Invite ${result.status.replace(/_/g, ' ')}`
        );
        return;
      }

      // Already on that trip — just refresh roster.
      if (isLiveParty() && getState().party.id === result.partyId) {
        const { fetchPartySnapshot } = await import('@/lib/partySync');
        await fetchPartySnapshot(result.partyId);
        router.replace('/(tabs)/map');
        return;
      }

      // Switch into the invited trip (leave the current one or any leftover membership).
      await leaveParty();

      const userId = await ensureAnonSession();
      let displayName = getMyNameSync() ?? 'Buddy';
      try {
        const { fetchProfiles } = await import('@/lib/profiles');
        const profiles = await fetchProfiles([userId]);
        if (profiles[0]?.displayName) displayName = profiles[0].displayName;
      } catch {
        // keep default
      }

      enterLiveParty({
        partyId: result.partyId,
        inviteCode: result.inviteCode,
        partyName: result.partyName,
        userId,
        displayName,
        role: 'member',
      });
      router.replace('/(tabs)/map');
      showDialog(
        'Joined trip',
        invite
          ? `You're on ${result.partyName} with ${invite.inviterName}.`
          : `You're on ${result.partyName}.`
      );
    };

    const decline = async (inviteId: string) => {
      const result = await respondToPartyInvite(inviteId, false);
      if (result.status !== 'declined' && result.status !== 'expired') {
        showDialog(
          'Invite',
          result.status === 'error' ? result.message ?? 'Could not decline' : 'Could not decline'
        );
      }
    };

    return { incoming, outgoing, accept, decline, selfId };
  }, [state, router]);
}
