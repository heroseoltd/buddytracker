-- messages INSERT → notify-message Edge Function via pg_net.
-- Skips type = 'system' in the function (SOS already pushes).

create extension if not exists pg_net with schema extensions;

create or replace function public.notify_message_webhook()
returns trigger
language plpgsql
security definer
set search_path = public, net
as $$
begin
  if NEW.type = 'system' then
    return NEW;
  end if;

  perform net.http_post(
    url := 'https://jqrtjiaphlvpnggphxra.supabase.co/functions/v1/notify-message',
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

drop trigger if exists notify_message_on_insert on public.messages;
create trigger notify_message_on_insert
  after insert on public.messages
  for each row
  execute function public.notify_message_webhook();
