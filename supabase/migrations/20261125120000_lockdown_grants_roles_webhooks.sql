-- Security lock-down. Three independent fixes; safe to re-run.
--
--   1. Server-only functions were still executable by every client.
--   2. A member could rewrite their own membership row, including `role`.
--   3. The push webhooks carried no proof that they came from this database,
--      and a webhook failure could roll back the row that fired it.

-- ---------------------------------------------------------------------------
-- 1. Server-only functions
--
-- Postgres grants EXECUTE on every new function to PUBLIC. Revoking from
-- `anon, authenticated` alone leaves that grant in place, so both roles could
-- still call these through /rest/v1/rpc — purge_expired_parties('-100 years')
-- would have deleted every party. Any new server-only function needs the same
-- three-role revoke.
-- ---------------------------------------------------------------------------

revoke execute on function
  public.generate_invite_code(int),
  public.purge_old_location_pings(int),
  public.purge_expired_parties(interval),
  public.purge_old_join_attempts()
from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. Membership rows: what a client may change directly
--
-- RLS decides *which rows* a client may update but cannot compare OLD with NEW,
-- so `memberships_update_self` let any member set role = 'owner' on their own
-- row, and let a removed member clear their own left_at.
--
-- The trigger function is deliberately NOT security definer: `current_user` is
-- then `authenticated` for a direct client write and the function owner inside
-- join_party() / leave_party() / respond_party_invite(), which stay trusted.
-- ---------------------------------------------------------------------------

create or replace function public.guard_membership_update()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;

  if new.party_id is distinct from old.party_id
     or new.user_id is distinct from old.user_id
     or new.joined_at is distinct from old.joined_at then
    raise exception 'membership identity columns cannot be changed'
      using errcode = '42501';
  end if;

  if new.role is distinct from old.role then
    raise exception 'membership role cannot be changed directly'
      using errcode = '42501';
  end if;

  -- Leaving (null -> timestamp) is fine. Coming back goes through join_party().
  if old.left_at is not null and new.left_at is distinct from old.left_at then
    raise exception 'rejoining goes through join_party()'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists memberships_guard_update on public.memberships;
create trigger memberships_guard_update
  before update on public.memberships
  for each row execute function public.guard_membership_update();

-- ---------------------------------------------------------------------------
-- 3. Push webhooks
--
-- The Edge Functions are deployed with verify_jwt off so pg_net can reach them,
-- which also means anyone on the internet can. They now re-read the row from
-- the database instead of trusting the request body, and when a shared secret
-- is configured they reject requests that do not carry it.
--
-- To turn the secret on (do both, then redeploy the functions):
--   select vault.create_secret('<long random string>', 'webhook_secret');
--   supabase secrets set WEBHOOK_SECRET=<the same string>
--
-- Both triggers swallow their own errors: a push that cannot be queued must
-- never roll back the SOS or the chat message that fired it.
-- ---------------------------------------------------------------------------

create extension if not exists pg_net with schema extensions;

create or replace function public.webhook_secret()
returns text
language plpgsql
set search_path = public
as $$
declare
  v_secret text;
begin
  begin
    -- Dynamic so this file still applies where Vault is not installed.
    execute 'select decrypted_secret from vault.decrypted_secrets where name = $1 limit 1'
      into v_secret
      using 'webhook_secret';
  exception when others then
    v_secret := null;
  end;
  return nullif(v_secret, '');
end;
$$;

revoke execute on function public.webhook_secret() from public, anon, authenticated;

create or replace function public.notify_sos_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json');
  v_secret text;
begin
  begin
    v_secret := public.webhook_secret();
    if v_secret is not null then
      v_headers := v_headers || jsonb_build_object('x-webhook-secret', v_secret);
    end if;

    perform net.http_post(
      url := 'https://jqrtjiaphlvpnggphxra.supabase.co/functions/v1/notify-sos',
      headers := v_headers,
      body := jsonb_build_object(
        'type', 'INSERT',
        'table', TG_TABLE_NAME,
        'schema', TG_TABLE_SCHEMA,
        'record', to_jsonb(NEW),
        'old_record', null
      )
    );
  exception when others then
    raise warning 'notify_sos_webhook could not queue the push: %', sqlerrm;
  end;
  return NEW;
end;
$$;

create or replace function public.notify_message_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
declare
  v_headers jsonb := jsonb_build_object('Content-Type', 'application/json');
  v_secret text;
begin
  if NEW.type = 'system' then
    return NEW;
  end if;

  begin
    v_secret := public.webhook_secret();
    if v_secret is not null then
      v_headers := v_headers || jsonb_build_object('x-webhook-secret', v_secret);
    end if;

    perform net.http_post(
      url := 'https://jqrtjiaphlvpnggphxra.supabase.co/functions/v1/notify-message',
      headers := v_headers,
      body := jsonb_build_object(
        'type', 'INSERT',
        'table', TG_TABLE_NAME,
        'schema', TG_TABLE_SCHEMA,
        'record', to_jsonb(NEW),
        'old_record', null
      )
    );
  exception when others then
    raise warning 'notify_message_webhook could not queue the push: %', sqlerrm;
  end;
  return NEW;
end;
$$;
