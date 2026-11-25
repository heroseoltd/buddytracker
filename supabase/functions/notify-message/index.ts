/**
 * notify-message — Supabase Edge Function
 *
 * Target of the `notify_message_on_insert` trigger on `messages`.
 * Pushes to other live party members via Expo. Skips the sender and
 * SOS `system` rows (those already go through notify-sos).
 *
 * Deployed with verify_jwt off so pg_net can reach it, so — as in notify-sos —
 * nothing in the request body is trusted except the row id. The sender, the
 * party and the text all come from the database row, which must exist and be
 * recent. When WEBHOOK_SECRET is set, requests must carry it in
 * `x-webhook-secret`; message ids are sequential, so set it.
 *
 * Deploy:
 *   supabase functions deploy notify-message --no-verify-jwt
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

/** pg_net delivers within seconds; anything older is a replay, not a webhook. */
const MAX_AGE_MS = 5 * 60 * 1000;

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
function extractId(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { record?: { id?: unknown }; id?: unknown };
  const raw = b.record?.id ?? b.id;
  if (typeof raw !== 'number' && typeof raw !== 'string') return null;
  const id = String(raw);
  return /^\d{1,18}$/.test(id) ? id : null;
}

function previewText(text: string): string {
  const trimmed = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!trimmed) return 'New message';
  return trimmed.length > 120 ? `${trimmed.slice(0, 117)}…` : trimmed;
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!supabaseUrl || !serviceKey) {
    console.error('notify-message: missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
    return json({ error: 'not_configured' }, 500);
  }

  const expectedSecret = Deno.env.get('WEBHOOK_SECRET') ?? '';
  if (expectedSecret) {
    const got = req.headers.get('x-webhook-secret') ?? '';
    if (!timingSafeEqual(got, expectedSecret)) {
      return json({ error: 'unauthorized' }, 401);
    }
  } else {
    console.warn('notify-message: WEBHOOK_SECRET is not set — callers are not authenticated');
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'invalid_payload' }, 400);
  }

  const id = extractId(body);
  if (!id) {
    return json({ error: 'invalid_payload' }, 400);
  }

  const supabase = createClient(supabaseUrl, serviceKey);

  // The database is the source of truth, not the request.
  const { data: message, error: msgErr } = await supabase
    .from('messages')
    .select('id, party_id, user_id, text, type, created_at')
    .eq('id', id)
    .maybeSingle();

  if (msgErr) {
    console.error('notify-message: messages lookup failed', msgErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }
  if (!message) {
    return json({ sent: 0, skipped: 'not_found' }, 404);
  }
  // SOS already notifies; don't double-ping for the system chat line.
  if (message.type === 'system') {
    return json({ sent: 0, skipped: 'system' });
  }
  if (Date.now() - Date.parse(message.created_at as string) > MAX_AGE_MS) {
    return json({ sent: 0, skipped: 'stale' });
  }

  const { data: members, error: memErr } = await supabase
    .from('memberships')
    .select('user_id, display_name')
    .eq('party_id', message.party_id)
    .is('left_at', null);

  if (memErr) {
    console.error('notify-message: memberships lookup failed', memErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }

  const senderName =
    (members ?? []).find((m) => m.user_id === message.user_id)?.display_name?.trim() ||
    'Someone';

  const userIds = (members ?? [])
    .map((m) => m.user_id as string)
    .filter((uid) => uid && uid !== message.user_id);

  if (userIds.length === 0) {
    return json({ sent: 0 });
  }

  const { data: tokens, error: tokErr } = await supabase
    .from('push_tokens')
    .select('expo_push_token, user_id')
    .in('user_id', userIds);

  if (tokErr) {
    console.error('notify-message: push_tokens lookup failed', tokErr.message);
    return json({ error: 'lookup_failed' }, 500);
  }

  const messages = (tokens ?? []).map((t) => ({
    to: t.expo_push_token,
    title: senderName,
    body: previewText(message.text as string),
    sound: 'default',
    channelId: 'chat',
    data: {
      type: 'chat',
      messageId: String(message.id),
      partyId: message.party_id,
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
      console.error('notify-message: Expo push rejected', pushRes.status, await pushRes.text());
      return json({ sent: 0, error: 'push_failed' }, 502);
    }
    return json({ sent: messages.length });
  } catch (e) {
    console.error('notify-message: Expo push request failed', e);
    return json({ sent: 0, error: 'push_failed' }, 502);
  }
});
