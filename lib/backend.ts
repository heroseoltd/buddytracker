/**
 * Backend seam: mock flush for fixture parties; Supabase when live + configured.
 */

import type { FlushHandlers, QueuedPing } from '@/lib/queue';
import { ensureAnonSession, hasSupabaseConfig, getSupabase } from '@/lib/supabase';
import { applyFlushedPing, isLiveParty, recordFlushedPings } from '@/lib/store';

function mockFlushHandlers(): FlushHandlers {
  return {
    upsertCurrent: async (ping: QueuedPing) => {
      applyFlushedPing(ping);
    },
    insertPings: async (pings: QueuedPing[]) => {
      recordFlushedPings(pings);
    },
  };
}

export async function getFlushHandlers(): Promise<FlushHandlers> {
  // Fixture demo must not hit Supabase — and never write as the anon role.
  if (!hasSupabaseConfig() || !isLiveParty()) {
    return mockFlushHandlers();
  }

  await ensureAnonSession();
  const supabase = getSupabase();

  return {
    upsertCurrent: async (ping: QueuedPing) => {
      const { error } = await supabase.from('current_positions').upsert(
        {
          party_id: ping.partyId,
          user_id: ping.userId,
          lat: ping.lat,
          lng: ping.lng,
          altitude: ping.altitude,
          altitude_source: ping.altitudeSource,
          pressure_hpa: ping.pressureHpa,
          accuracy: ping.accuracy,
          heading: ping.heading,
          speed: ping.speed,
          battery_level: ping.batteryLevel,
          updated_at: new Date(ping.recordedAt).toISOString(),
        },
        { onConflict: 'party_id,user_id' }
      );
      if (error) throw error;
    },
    insertPings: async (pings: QueuedPing[]) => {
      if (pings.length === 0) return;
      const rows = pings.map((p) => ({
        party_id: p.partyId,
        user_id: p.userId,
        lat: p.lat,
        lng: p.lng,
        altitude: p.altitude,
        altitude_source: p.altitudeSource,
        pressure_hpa: p.pressureHpa,
        recorded_at: new Date(p.recordedAt).toISOString(),
      }));
      const { error } = await supabase.from('location_pings').insert(rows);
      if (error) throw error;
    },
  };
}
