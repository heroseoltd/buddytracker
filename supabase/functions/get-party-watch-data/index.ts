/**
 * get-party-watch-data — friends & family read-only gate.
 *
 * Accepts a high-entropy watch code, verifies expires_at / revoked_at with the
 * service role, rate-limits, and returns current_positions + latest SOS only.
 * Never expose a Supabase client with table access to the web viewer.
 *
 * Deploy:
 *   supabase functions deploy get-party-watch-data --no-verify-jwt
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

type Body = { code?: string };

/** In-isolate rate limit (resets on cold start — fine for MVP). */
const attempts = new Map<string, { n: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 40;

function clientIp(req: Request): string {
  return (
    req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    req.headers.get('cf-connecting-ip') ||
    'unknown'
  );
}

function rateLimited(key: string): boolean {
  const now = Date.now();
  const row = attempts.get(key);
  if (!row || now > row.resetAt) {
    attempts.set(key, { n: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  row.n += 1;
  return row.n > MAX_ATTEMPTS;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: cors });
  }
  if (req.method !== 'POST') {
    return new Response('Method not allowed', { status: 405, headers: cors });
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    return new Response('Missing Supabase env', { status: 500, headers: cors });
  }

  const ip = clientIp(req);
  if (rateLimited(`ip:${ip}`)) {
    return new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), {
      status: 429,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  let body: Body;
  try {
    body = (await req.json()) as Body;
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'invalid_json' }), {
      status: 400,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const code = (body.code ?? '').trim();
  if (code.length < 32) {
    return new Response(JSON.stringify({ ok: false, error: 'invalid_or_expired_code' }), {
      status: 400,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  if (rateLimited(`code:${code.slice(0, 16)}`)) {
    return new Response(JSON.stringify({ ok: false, error: 'rate_limited' }), {
      status: 429,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  const { data: link, error: linkErr } = await supabase
    .from('watch_links')
    .select('id, party_id, expires_at, revoked_at')
    .eq('code', code)
    .maybeSingle();

  if (linkErr) {
    return new Response(JSON.stringify({ ok: false, error: 'server_error' }), {
      status: 500,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const now = Date.now();
  const expired =
    !link ||
    link.revoked_at != null ||
    (link.expires_at != null && new Date(link.expires_at).getTime() < now);

  if (expired) {
    return new Response(JSON.stringify({ ok: false, error: 'invalid_or_expired_code' }), {
      status: 404,
      headers: { ...cors, 'Content-Type': 'application/json' },
    });
  }

  const partyId = link.party_id as string;

  const [{ data: party }, { data: members }, { data: positions }, { data: sosRows }] =
    await Promise.all([
      supabase.from('parties').select('name').eq('id', partyId).maybeSingle(),
      supabase
        .from('memberships')
        .select('user_id, display_name, is_sharing')
        .eq('party_id', partyId)
        .is('left_at', null),
      supabase
        .from('current_positions')
        .select('user_id, lat, lng, altitude, updated_at')
        .eq('party_id', partyId),
      supabase
        .from('sos_events')
        .select('id, user_id, created_at, resolved_at')
        .eq('party_id', partyId)
        .is('resolved_at', null)
        .order('created_at', { ascending: false })
        .limit(1),
    ]);

  const nameByUser = new Map(
    (members ?? []).map((m) => [m.user_id as string, m.display_name as string])
  );
  const sharing = new Set(
    (members ?? []).filter((m) => m.is_sharing).map((m) => m.user_id as string)
  );

  const positionsOut = (positions ?? [])
    .filter((p) => sharing.has(p.user_id as string))
    .map((p) => ({
      displayName: nameByUser.get(p.user_id as string) ?? 'Walker',
      lat: p.lat as number,
      lng: p.lng as number,
      altitude: (p.altitude as number | null) ?? null,
      updatedAt: p.updated_at as string,
    }));

  const activeSos = sosRows?.[0] ?? null;
  const sos = activeSos
    ? {
        active: true as const,
        createdAt: activeSos.created_at as string,
        raiserName: nameByUser.get(activeSos.user_id as string) ?? 'Someone',
      }
    : { active: false as const };

  return new Response(
    JSON.stringify({
      ok: true,
      partyName: (party?.name as string) ?? 'Trip',
      positions: positionsOut,
      sos,
    }),
    { headers: { ...cors, 'Content-Type': 'application/json' } }
  );
});
