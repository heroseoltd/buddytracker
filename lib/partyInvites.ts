/**
 * Directed in-app trip invites (invitee sees Accept/Decline in Profile / Map).
 */

import type { RealtimeChannel } from '@supabase/supabase-js';

import { ensureAnonSession, getSupabase, hasSupabaseConfig } from '@/lib/supabase';
import {
  applyRemotePartyInvites,
  getState,
  isLiveParty,
  removePartyInvite,
} from '@/lib/store';
import type { PartyInvite, PartyInviteStatus } from '@/types/party';

type InviteRow = {
  id: string;
  party_id: string;
  inviter_id: string;
  invitee_id: string;
  party_name: string | null;
  inviter_name: string | null;
  status: PartyInviteStatus;
  created_at: string;
  expires_at: string;
};

let inviteChannel: RealtimeChannel | null = null;

function mapInvite(row: InviteRow): PartyInvite {
  return {
    id: String(row.id),
    partyId: row.party_id,
    partyName: row.party_name?.trim() || 'Trip',
    inviterId: row.inviter_id,
    inviterName: row.inviter_name?.trim() || 'Someone',
    inviteeId: row.invitee_id,
    status: row.status,
    createdAt: new Date(row.created_at).getTime(),
    expiresAt: new Date(row.expires_at).getTime(),
  };
}

export async function fetchMyPartyInvites(): Promise<void> {
  if (!hasSupabaseConfig()) return;
  const userId = await ensureAnonSession();
  const { data, error } = await getSupabase()
    .from('party_invites')
    .select(
      'id, party_id, inviter_id, invitee_id, party_name, inviter_name, status, created_at, expires_at'
    )
    .or(`invitee_id.eq.${userId},inviter_id.eq.${userId}`)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(40);
  if (error) {
    console.warn('party_invites fetch failed', error.message);
    return;
  }
  applyRemotePartyInvites(((data as InviteRow[] | null) ?? []).map(mapInvite));
}

export async function startPartyInviteSync(): Promise<() => void> {
  if (!hasSupabaseConfig()) return () => {};
  await fetchMyPartyInvites();
  const userId = await ensureAnonSession();
  const supabase = getSupabase();

  if (inviteChannel) {
    await supabase.removeChannel(inviteChannel);
    inviteChannel = null;
  }

  inviteChannel = supabase
    .channel(`party-invites:${userId}`)
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'party_invites',
        filter: `invitee_id=eq.${userId}`,
      },
      () => {
        void fetchMyPartyInvites();
      }
    )
    .on(
      'postgres_changes',
      {
        event: '*',
        schema: 'public',
        table: 'party_invites',
        filter: `inviter_id=eq.${userId}`,
      },
      () => {
        void fetchMyPartyInvites();
      }
    )
    .subscribe();

  return () => {
    if (inviteChannel) {
      void supabase.removeChannel(inviteChannel);
      inviteChannel = null;
    }
  };
}

export type InviteToPartyResult =
  | { status: 'invited'; inviteId: string }
  | {
      status:
        | 'not_authenticated'
        | 'invalid_invitee'
        | 'not_a_member'
        | 'party_unavailable'
        | 'already_member'
        | 'error';
      message?: string;
    };

export async function inviteContactToParty(inviteeUserId: string): Promise<InviteToPartyResult> {
  if (!hasSupabaseConfig() || !isLiveParty()) {
    return { status: 'error', message: 'In-app invites need a live trip with Supabase.' };
  }
  await ensureAnonSession();
  const partyId = getState().party.id;
  const { data, error } = await getSupabase().rpc('invite_to_party', {
    p_party_id: partyId,
    p_invitee_id: inviteeUserId,
  });
  if (error) return { status: 'error', message: error.message };
  const row = (Array.isArray(data) ? data[0] : data) as {
    status: string;
    invite_id?: string;
  };
  if (row.status === 'invited' && row.invite_id) {
    await fetchMyPartyInvites();
    return { status: 'invited', inviteId: String(row.invite_id) };
  }
  return { status: row.status as InviteToPartyResult['status'] };
}

export type RespondInviteResult =
  | {
      status: 'accepted';
      partyId: string;
      inviteCode: string;
      partyName: string;
    }
  | { status: 'declined' | 'expired' | 'party_unavailable' | 'not_found' | 'error'; message?: string };

export async function respondToPartyInvite(
  inviteId: string,
  accept: boolean
): Promise<RespondInviteResult> {
  if (!hasSupabaseConfig()) {
    return { status: 'error', message: 'Supabase required' };
  }
  await ensureAnonSession();
  const { data, error } = await getSupabase().rpc('respond_party_invite', {
    p_invite_id: inviteId,
    p_accept: accept,
  });
  if (error) return { status: 'error', message: error.message };
  const row = (Array.isArray(data) ? data[0] : data) as {
    status: string;
    party_id?: string;
    invite_code?: string;
    party_name?: string;
  };

  if (!accept && row.status === 'declined') {
    removePartyInvite(inviteId);
    return { status: 'declined' };
  }

  if (row.status === 'accepted' && row.party_id && row.invite_code) {
    removePartyInvite(inviteId);
    return {
      status: 'accepted',
      partyId: String(row.party_id),
      inviteCode: String(row.invite_code),
      partyName: String(row.party_name ?? 'Trip'),
    };
  }

  removePartyInvite(inviteId);
  return { status: row.status as RespondInviteResult['status'] };
}
