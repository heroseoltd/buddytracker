import AsyncStorage from '@react-native-async-storage/async-storage';

import { inviteMessageForContact } from '@/lib/invite';
import {
  isFixtureDisplayName,
  isFixturePartyId,
  isFixtureUserId,
} from '@/lib/mockData';
import {
  formatDuration,
  formatElevation,
  formatTripDistance,
  summarizeTrail,
} from '@/lib/tripSummary';
import type { TrailPoint } from '@/types/party';

const KEY = 'bt.savedContacts';

export type SavedContact = {
  id: string;
  displayName: string;
  /** Optional free-text (phone, handle, etc.) — local only. */
  note: string | null;
  lastSeenAt: number;
  lastPartyName: string | null;
  /**
   * Last known Trailmates user id from a shared trip. Required for in-app
   * invites; without it Invite falls back to the OS share sheet.
   */
  lastUserId?: string | null;
  tripCount: number;
  totalDistanceM: number;
  totalElevationGainM: number;
  totalElevationLossM: number;
  totalDurationMs: number;
  lastDistanceM: number | null;
  lastElevationGainM: number | null;
  lastElevationLossM: number | null;
  lastDurationMs: number | null;
  lastPingCount: number | null;
  lastRecordedPartyId: string | null;
};

export type ContactWalk = {
  distanceM: number;
  elevationGainM: number | null;
  elevationLossM: number | null;
  durationMs: number;
  pingCount: number;
};

type Listener = () => void;
const listeners = new Set<Listener>();

let contacts: SavedContact[] = [];
let loaded = false;

function emit() {
  for (const l of listeners) l();
}

function sortContacts(list: SavedContact[]): SavedContact[] {
  return [...list].sort(
    (a, b) => b.lastSeenAt - a.lastSeenAt || a.displayName.localeCompare(b.displayName)
  );
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function isFixtureContact(c: {
  id?: string;
  displayName?: string;
  lastUserId?: string | null;
}): boolean {
  if (isFixtureUserId(c.lastUserId)) return true;
  if (isFixtureDisplayName(c.displayName)) return true;
  return false;
}

function emptyStats(): Pick<
  SavedContact,
  | 'tripCount'
  | 'totalDistanceM'
  | 'totalElevationGainM'
  | 'totalElevationLossM'
  | 'totalDurationMs'
  | 'lastDistanceM'
  | 'lastElevationGainM'
  | 'lastElevationLossM'
  | 'lastDurationMs'
  | 'lastPingCount'
  | 'lastRecordedPartyId'
> {
  return {
    tripCount: 0,
    totalDistanceM: 0,
    totalElevationGainM: 0,
    totalElevationLossM: 0,
    totalDurationMs: 0,
    lastDistanceM: null,
    lastElevationGainM: null,
    lastElevationLossM: null,
    lastDurationMs: null,
    lastPingCount: null,
    lastRecordedPartyId: null,
  };
}

export function normalizeContact(raw: Partial<SavedContact> & { id: string; displayName: string }): SavedContact {
  return {
    id: raw.id,
    displayName: raw.displayName,
    note: raw.note ?? null,
    lastSeenAt: asNumber(raw.lastSeenAt, Date.now()),
    lastPartyName: raw.lastPartyName ?? null,
    lastUserId: raw.lastUserId ?? null,
    tripCount: asNumber(raw.tripCount),
    totalDistanceM: asNumber(raw.totalDistanceM),
    totalElevationGainM: asNumber(raw.totalElevationGainM),
    totalElevationLossM: asNumber(raw.totalElevationLossM),
    totalDurationMs: asNumber(raw.totalDurationMs),
    lastDistanceM: asNullableNumber(raw.lastDistanceM),
    lastElevationGainM: asNullableNumber(raw.lastElevationGainM),
    lastElevationLossM: asNullableNumber(raw.lastElevationLossM),
    lastDurationMs: asNullableNumber(raw.lastDurationMs),
    lastPingCount: asNullableNumber(raw.lastPingCount),
    lastRecordedPartyId: raw.lastRecordedPartyId ?? null,
  };
}

/** Fold a walk into lifetime totals. Re-recording the same party updates in place. */
export function applyWalkToContact(
  contact: SavedContact,
  walk: ContactWalk,
  partyId: string,
  partyName: string,
  now = Date.now()
): SavedContact {
  const sameParty = contact.lastRecordedPartyId === partyId;
  const prevDist = sameParty ? (contact.lastDistanceM ?? 0) : 0;
  const prevGain = sameParty ? (contact.lastElevationGainM ?? 0) : 0;
  const prevLoss = sameParty ? (contact.lastElevationLossM ?? 0) : 0;
  const prevDur = sameParty ? (contact.lastDurationMs ?? 0) : 0;
  const tripCount = sameParty ? contact.tripCount : contact.tripCount + 1;
  const gain = walk.elevationGainM ?? 0;
  const loss = walk.elevationLossM ?? 0;

  return {
    ...contact,
    lastSeenAt: now,
    lastPartyName: partyName,
    lastRecordedPartyId: partyId,
    tripCount,
    totalDistanceM: Math.max(0, contact.totalDistanceM - prevDist + walk.distanceM),
    totalElevationGainM: Math.max(0, contact.totalElevationGainM - prevGain + gain),
    totalElevationLossM: Math.max(0, contact.totalElevationLossM - prevLoss + loss),
    totalDurationMs: Math.max(0, contact.totalDurationMs - prevDur + walk.durationMs),
    lastDistanceM: walk.distanceM,
    lastElevationGainM: walk.elevationGainM,
    lastElevationLossM: walk.elevationLossM,
    lastDurationMs: walk.durationMs,
    lastPingCount: walk.pingCount,
  };
}

export function contactStatsLine(c: SavedContact): string {
  const trips = c.tripCount;
  if (trips <= 0 && !(c.totalDistanceM > 0)) {
    return c.lastPartyName ? `Last trip: ${c.lastPartyName}` : 'No walks recorded yet';
  }
  const bits = [
    formatTripDistance(c.totalDistanceM),
    c.totalElevationGainM > 0 ? `↑ ${Math.round(c.totalElevationGainM)} m` : null,
    trips > 0 ? `${trips} ${trips === 1 ? 'trip' : 'trips'}` : null,
  ].filter(Boolean);
  return bits.join(' · ');
}

export function contactDetailLines(c: SavedContact, thisTrip?: ContactWalk | null): string[] {
  const lines = [
    c.lastPartyName ? `Last trip: ${c.lastPartyName}` : null,
    c.tripCount > 0 ? `${c.tripCount} ${c.tripCount === 1 ? 'trip' : 'trips'} together` : 'No finished walks yet',
    `Distance: ${formatTripDistance(c.totalDistanceM)}`,
    `Ascent / descent: ${formatElevation(c.tripCount > 0 ? c.totalElevationGainM : null)} / ${formatElevation(c.tripCount > 0 ? c.totalElevationLossM : null)}`,
    c.totalDurationMs > 0 ? `Time together: ${formatDuration(c.totalDurationMs)}` : null,
    c.lastDistanceM != null
      ? `Last walk: ${formatTripDistance(c.lastDistanceM)}${
          c.lastElevationGainM != null ? ` · ↑ ${Math.round(c.lastElevationGainM)} m` : ''
        }${c.lastDurationMs != null ? ` · ${formatDuration(c.lastDurationMs)}` : ''}`
      : null,
    thisTrip
      ? `This trip: ${formatTripDistance(thisTrip.distanceM)}${
          thisTrip.elevationGainM != null ? ` · ↑ ${Math.round(thisTrip.elevationGainM)} m` : ''
        } · ${formatDuration(thisTrip.durationMs)}`
      : null,
  ];
  return lines.filter(Boolean) as string[];
}

async function persist(): Promise<void> {
  try {
    await AsyncStorage.setItem(KEY, JSON.stringify(contacts));
  } catch {
    // ignore
  }
}

export function getContacts(): SavedContact[] {
  return contacts;
}

export async function loadContacts(): Promise<SavedContact[]> {
  const first = !loaded;
  if (first) {
    try {
      const raw = await AsyncStorage.getItem(KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<SavedContact>[];
        if (Array.isArray(parsed)) {
          contacts = sortContacts(
            parsed
              .filter(
                (c): c is Partial<SavedContact> & { id: string; displayName: string } =>
                  !!c &&
                  typeof c.id === 'string' &&
                  typeof c.displayName === 'string' &&
                  !!c.displayName.trim()
              )
              .map(normalizeContact)
          );
        }
      }
    } catch {
      contacts = [];
    }
    loaded = true;
  }

  const kept = contacts.filter((c) => !isFixtureContact(c));
  const purged = kept.length !== contacts.length;
  if (purged) {
    contacts = kept;
    await persist();
  }
  if (first || purged) emit();
  return contacts;
}

export function subscribeContacts(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function slugId(name: string): string {
  return `c-${name.trim().toLowerCase().replace(/\s+/g, '-')}`;
}

/**
 * Remember party members (except self) so the next trip can invite them.
 * Prefer matching by lastUserId, then display name.
 * Demo/fixture people are never stored.
 */
export async function rememberPartyMembers(opts: {
  selfId: string;
  partyId?: string | null;
  partyName: string;
  members: Array<{ userId: string; displayName: string }>;
}): Promise<void> {
  if (isFixturePartyId(opts.partyId)) return;
  await loadContacts();
  const now = Date.now();
  let changed = false;
  const next = [...contacts];

  for (const m of opts.members) {
    if (m.userId === opts.selfId) continue;
    if (isFixtureUserId(m.userId) || isFixtureDisplayName(m.displayName)) continue;
    const name = m.displayName.trim();
    if (!name) continue;
    const id = slugId(name);
    const idx = next.findIndex(
      (c) =>
        c.lastUserId === m.userId ||
        c.id === id ||
        c.displayName.toLowerCase() === name.toLowerCase()
    );
    if (idx >= 0) {
      next[idx] = {
        ...next[idx],
        displayName: name,
        lastSeenAt: now,
        lastPartyName: opts.partyName,
        lastUserId: m.userId,
      };
    } else {
      next.push({
        id,
        displayName: name,
        note: null,
        lastSeenAt: now,
        lastPartyName: opts.partyName,
        lastUserId: m.userId,
        ...emptyStats(),
      });
    }
    changed = true;
  }

  if (!changed) return;
  contacts = sortContacts(next).slice(0, 40);
  emit();
  await persist();
}

/** Add each member's trail from this party into their lifetime stats. */
export async function recordPartyMemberWalks(opts: {
  selfId: string;
  partyId: string;
  partyName: string;
  members: Array<{ userId: string; displayName: string; joinedAt?: number }>;
  trails: Record<string, TrailPoint[]>;
  now?: number;
}): Promise<void> {
  if (isFixturePartyId(opts.partyId)) return;
  await rememberPartyMembers({
    selfId: opts.selfId,
    partyId: opts.partyId,
    partyName: opts.partyName,
    members: opts.members,
  });
  await loadContacts();
  const now = opts.now ?? Date.now();
  let changed = false;
  const next = contacts.map((c) => {
    const member = opts.members.find(
      (m) =>
        m.userId !== opts.selfId &&
        (c.lastUserId === m.userId ||
          c.displayName.toLowerCase() === m.displayName.trim().toLowerCase())
    );
    if (!member) return c;
    if (isFixtureUserId(member.userId) || isFixtureDisplayName(member.displayName)) return c;
    const trail = opts.trails[member.userId] ?? [];
    const walk = summarizeTrail(trail, { startedAt: member.joinedAt, now });
    changed = true;
    return applyWalkToContact(c, walk, opts.partyId, opts.partyName, now);
  });
  if (!changed) return;
  contacts = sortContacts(next);
  emit();
  await persist();
}

export async function addContact(displayName: string, note?: string | null): Promise<SavedContact> {
  await loadContacts();
  const name = displayName.trim();
  if (!name) throw new Error('Name required');
  if (isFixtureDisplayName(name)) {
    throw new Error('That name is a demo character — add a real hiking buddy instead.');
  }
  const id = slugId(name);
  const existing = contacts.find((c) => c.id === id);
  const row = normalizeContact({
    ...(existing ?? emptyStats()),
    id,
    displayName: name,
    note: note?.trim() || existing?.note || null,
    lastSeenAt: Date.now(),
    lastPartyName: existing?.lastPartyName ?? null,
    lastUserId: existing?.lastUserId ?? null,
  });
  contacts = sortContacts([row, ...contacts.filter((c) => c.id !== id)]).slice(0, 40);
  emit();
  await persist();
  return row;
}

export async function removeContact(id: string): Promise<void> {
  await loadContacts();
  contacts = contacts.filter((c) => c.id !== id);
  emit();
  await persist();
}

export function inviteMessageFor(
  contact: SavedContact,
  inviteCode: string,
  partyName?: string | null
): string {
  return inviteMessageForContact(contact, inviteCode, partyName);
}

export function contactCanInviteInApp(contact: SavedContact): boolean {
  return typeof contact.lastUserId === 'string' && contact.lastUserId.length > 0;
}
