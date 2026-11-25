/**
 * notify-sos — Supabase Edge Function
 *
 * Target of the `notify_sos_on_insert` trigger on `sos_events`.
 * Looks up the other party members' Expo push tokens and sends via the Expo
 * Push API.
 *
 * This function is deployed with verify_jwt off so pg_net can reach it, which
 * means anyone on the internet can reach it too. So:
 *   - Nothing in the request body is trusted except the row id. The row is
 *     re-read with the service role, and a missing, resolved or old row sends
 *     nothing.
 *   - When WEBHOOK_SECRET is set, requests must carry it in `x-webhook-secret`.
 *     Without the secret an attacker who knows a live SOS id (party members
 *     only) could still re-trigger its push for a few minutes; with it they
 *     cannot. See supabase/functions/README.md.
 *
 * Secrets (supabase secrets set):
 *   WEBHOOK_SECRET      — shared with the database trigger (recommended)
 *   EXPO_ACCESS_TOKEN   — optional Expo access token for higher push limits
 *   SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY — injected automatically
 *
 * Deploy:
 *   supabase functions deploy notify-sos --no-verify-jwt
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

/** pg_net delivers within seconds; anything older is a replay, not a webhook. */
const MAX_AGE_MS = 5 * 60 * 1000;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  if (ab.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ab.length; i++) diff |= ab[i] ^ bb[i];
  return diff === 0;
}

/** The trigger wraps the row in `record`; accept a bare row too. */
function extractId(body: unknown): unknown {
  if (!body || typeof body !== 'object') return null;
  const b = body as { record?: { id?: unknown }; id?: unknown };
  return b.record?.id ?? b.id ?? null;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    console.error('notify-sos: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return json({ error: 'not_configured' }, 500);
  }

  const expectedSecret = Deno.env.get('WEBHOOK_SECRET') ?? '';
  if (expectedSecret) {
    const got = req.headers.get('x-webhook-secret') ?? '';
    if (!timingSafeEqual(got, expectedSecret)) {
      return json({ error: 'unauthorized' }, 401);
    }
  } else {
    console.warn('notify-sos: WEBHOOK_SECRET is not set — callers are not authenticated');
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_payload' }, 400);
  }

  const id = extractId(body);
  if (typeof id !== 'string' || !UUID_RE.test(id)) {
    return json({ error: 'invalid_payload' }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  // The database is the source of truth, not the request.
  const { data: sos, error: sosErr } = await supabase
    .from('sos_events')
    .select('id, party_id, user_id, created_at, resolved_at')
    .eq('id', id)
    .maybeSingle();

  if (sosErr) {
    console.error('notify-sos: sos_events lookup failed', sosErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }
  if (!sos) {
    return json({ sent: 0, skipped: 'not_found' }, 404);
  }
  if (sos.resolved_at) {
    return json({ sent: 0, skipped: 'resolved' });
  }
  if (Date.now() - Date.parse(sos.created_at as string) > MAX_AGE_MS) {
    return json({ sent: 0, skipped: 'stale' });
  }

  const { data: members, error: memErr } = await supabase
    .from('memberships')
    .select('user_id')
    .eq('party_id', sos.party_id)
    .is('left_at', null);

  if (memErr) {
    console.error('notify-sos: memberships lookup failed', memErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }

  const userIds = (members ?? [])
    .map((m) => m.user_id as string)
    .filter((uid) => uid && uid !== sos.user_id);

  if (userIds.length === 0) {
    return json({ sent: 0 });
  }

  const { data: tokens, error: tokErr } = await supabase
    .from('push_tokens')
    .select('expo_push_token, user_id')
    .in('user_id', userIds);

  if (tokErr) {
    console.error('notify-sos: push_tokens lookup failed', tokErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }

  // Not implemented yet: watch_links.notify_on_sos. Watch-link holders have no
  // push token, so that opt-in currently notifies nobody.

  const messages = (tokens ?? []).map((t) => ({
    to: t.expo_push_token,
    title: 'SOS',
    body: 'A party member raised an SOS. Open Trailmates.',
    sound: 'default',
    priority: 'high',
    channelId: 'sos',
    data: {
      type: 'sos',
      sosEventId: sos.id,
      partyId: sos.party_id,
    },
  }));

  if (messages.length === 0) {
    return json({ sent: 0 });
  }

  const expoHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const expoToken = Deno.env.get('EXPO_ACCESS_TOKEN');
  if (expoToken) expoHeaders.Authorization = `Bearer ${expoToken}`;

  try {
    const pushRes = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: expoHeaders,
      body: JSON.stringify(messages),
    });
    if (!pushRes.ok) {
      console.error('notify-sos: Expo push rejected', pushRes.status, await pushRes.text());
      return json({ sent: 0, error: 'push_failed' }, 502);
    }
    return json({ sent: messages.length });
  } catch (e) {
    console.error('notify-sos: Expo push request failed', e);
    return json({ sent: 0, error: 'push_failed' }, 502);
  }
});
