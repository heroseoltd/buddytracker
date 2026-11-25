/**
 * Invite deep links + share copy for car-park joins.
 */

import { APP_NAME } from './brand.ts';

/** Expo Router path that opens the join screen with a prefilled code. */
export function inviteDeepLink(inviteCode: string): string {
  const code = inviteCode.trim().toUpperCase();
  return `buddytracker://onboarding/join?code=${encodeURIComponent(code)}`;
}

export function inviteShareMessage(inviteCode: string, partyName?: string | null): string {
  const code = inviteCode.trim().toUpperCase();
  const trip = partyName?.trim() || 'my trip';
  return (
    `Join ${trip} on ${APP_NAME}.\n` +
    `Code: ${code}\n` +
    `Open link (if you have the app): ${inviteDeepLink(code)}\n` +
    `Or open ${APP_NAME} → Join with a code.`
  );
}

export function inviteMessageForContact(
  contact: { displayName: string },
  inviteCode: string,
  partyName?: string | null
): string {
  const code = inviteCode.trim().toUpperCase();
  const trip = partyName?.trim() || 'my trip';
  return (
    `Hi ${contact.displayName} — join ${trip} on ${APP_NAME}.\n` +
    `Code: ${code}\n` +
    `${inviteDeepLink(code)}`
  );
}

/** Pull an invite code from a typed string or deep-link URL. */
export function extractInviteCode(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const fromQuery = /[?&]code=([A-Za-z0-9]+)/i.exec(trimmed);
  if (fromQuery) {
    const code = fromQuery[1].toUpperCase();
    return code.length >= 8 ? code.slice(0, 8) : null;
  }

  const compact = trimmed.toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (compact.length >= 8) return compact.slice(0, 8);
  return null;
}
