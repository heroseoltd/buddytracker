-- sos_events INSERT → notify-sos Edge Function via pg_net.
-- notify-sos is deployed with verify_jwt disabled for this trigger.

create extension if not exists pg_net with schema extensions;

create or replace function public.notify_sos_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
begin
  perform net.http_post(
    url := 'https://jqrtjiaphlvpnggphxra.supabase.co/functions/v1/notify-sos',
    headers := jsonb_build_object('Content-Type', 'application/json'),
    body := jsonb_build_object(
      'type', 'INSERT',
      'table', TG_TABLE_NAME,
      'schema', TG_TABLE_SCHEMA,
      'record', to_jsonb(NEW),
      'old_record', null
    )
  );
  return NEW;
end;
$$;

drop trigger if exists notify_sos_on_insert on public.sos_events;
create trigger notify_sos_on_insert
  after insert on public.sos_events
  for each row
  execute function public.notify_sos_webhook();
