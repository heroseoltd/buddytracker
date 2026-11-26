/**
 * Starting a live trip, from wherever it is asked for: Home, a trip planned
 * ahead, or "walk this route now" in the planner. One place, so every entry
 * point leaves the old trip, creates the new one, and attaches the brief and
 * route the same way.
 */

import type { GpxTrack } from '@/lib/gpx';
import { getMyNameSync } from '@/lib/myName';
import {
  addGpxTrack,
  enterFixtureDemo,
  enterLiveParty,
  getState,
  leaveParty,
  updatePartyBrief,
  type PartyBriefInput,
} from '@/lib/store';
import { hasSupabaseConfig } from '@/lib/supabase';

export type StartTripResult =
  | { ok: true; /** Name of the route to follow on the map, if one was attached. */ followName: string | null; warning: string | null }
  | { ok: false; reason: string };

export function defaultTripName(now = Date.now()): string {
  const d = new Date(now);
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d.getDate()} ${months[d.getMonth()]} trip`;
}

/** The name other people will see for you; "Host" until you set one. */
export function localDisplayName(): string {
  const saved = getMyNameSync();
  if (saved) return saved;
  const { selfId, memberships } = getState();
  const name = memberships.find((m) => m.userId === selfId)?.displayName?.trim();
  if (name && name !== 'You' && name !== 'Buddy') return name.slice(0, 40);
  return 'Host';
}

function hasBrief(brief: PartyBriefInput | null | undefined): brief is PartyBriefInput {
  return (
    !!brief &&
    (brief.briefNotes != null ||
      brief.meetAt != null ||
      brief.returnBy != null ||
      brief.emergencyContactName != null ||
      brief.emergencyContactPhone != null)
  );
}

export async function startTrip(opts: {
  name: string;
  brief?: PartyBriefInput | null;
  route?: GpxTrack | null;
}): Promise<StartTripResult> {
  const name = opts.name.trim().slice(0, 80) || defaultTripName();
  let warning: string | null = null;

  try {
    if (!hasSupabaseConfig()) {
      // Demo build: the fixture party stands in for a real trip.
      enterFixtureDemo();
    } else {
      await leaveParty();
      const { ensureAnonSession, createPartyRemote } = await import('@/lib/supabase');
      const userId = await ensureAnonSession();
      const displayName = localDisplayName();
      const { partyId, inviteCode } = await createPartyRemote(name, displayName);
      enterLiveParty({
        partyId,
        inviteCode,
        partyName: name,
        userId,
        displayName,
        role: 'owner',
      });
    }
  } catch (e) {
    return { ok: false, reason: e instanceof Error ? e.message : 'Could not start the trip' };
  }

  // The trip exists from here on; a brief or route that fails to attach is a
  // warning, not a reason to pretend the trip did not start.
  if (hasBrief(opts.brief)) {
    const saved = updatePartyBrief(opts.brief);
    if (!saved.ok) warning = `Trip started, but the brief was not saved: ${saved.reason}`;
  }
  if (opts.route) addGpxTrack(opts.route);

  return { ok: true, followName: opts.route?.name ?? null, warning };
}

/**
 * Put a route on the map to follow now. On a live trip the whole party gets
 * it; otherwise it stays on this phone.
 */
export function putRouteOnMap(track: GpxTrack): { followName: string } {
  addGpxTrack(track);
  return { followName: track.name };
}
