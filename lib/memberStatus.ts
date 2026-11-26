import type { MemberStatus } from '@/types/party';

/** Statuses that mean "stopped on purpose" — pause no-movement check-in. */
export const CHECK_IN_PAUSE_STATUSES: MemberStatus[] = ['resting', 'at_camp'];

export function isCheckInPausedByStatus(
  status: MemberStatus | null | undefined
): boolean {
  return status === 'resting' || status === 'at_camp';
}

export const MEMBER_STATUS_LABEL: Record<MemberStatus, string> = {
  resting: 'Resting',
  at_camp: 'At camp',
  going_ahead: 'Going ahead',
  turning_back: 'Turning back',
};

export function memberStatusLabel(status: MemberStatus | null | undefined): string {
  if (!status) return '—';
  return MEMBER_STATUS_LABEL[status];
}
