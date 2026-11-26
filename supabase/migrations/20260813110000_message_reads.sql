-- Per-member chat read receipts (junction table, same shape as sos_acknowledgements).

create table if not exists public.message_reads (
  message_id bigint not null references public.messages(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  party_id uuid not null references public.parties(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

create index if not exists message_reads_party on public.message_reads (party_id, read_at desc);
create index if not exists message_reads_message on public.message_reads (message_id);

create or replace function public.message_party(p_message_id bigint)
returns uuid
language sql
security definer
set search_path = public
stable
as $$
  select party_id from messages where id = p_message_id;
$$;

alter table public.message_reads enable row level security;

drop policy if exists message_reads_select on public.message_reads;
create policy message_reads_select on public.message_reads
  for select using (public.is_party_member(party_id));

drop policy if exists message_reads_insert on public.message_reads;
create policy message_reads_insert on public.message_reads
  for insert with check (
    user_id = auth.uid()
    and public.is_party_member(party_id)
    and party_id = public.message_party(message_id)
  );

grant select, insert on public.message_reads to authenticated;
grant execute on function public.message_party(bigint) to authenticated;

-- Keep delete-my-data in sync.
create or replace function public.delete_my_data()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_pings bigint;
  v_messages bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select count(*) into v_pings from location_pings where user_id = v_uid;
  select count(*) into v_messages from messages where user_id = v_uid;

  delete from location_pings where user_id = v_uid;
  delete from current_positions where user_id = v_uid;
  delete from sos_acknowledgements where user_id = v_uid;
  delete from message_reads where user_id = v_uid;
  delete from map_markers where user_id = v_uid;
  delete from community_markers where user_id = v_uid;
  delete from profiles where user_id = v_uid;
  delete from messages where user_id = v_uid;
  delete from push_tokens where user_id = v_uid;
  delete from sos_events where user_id = v_uid;
  delete from memberships where user_id = v_uid;

  delete from parties p
  where p.created_by = v_uid
    and not exists (select 1 from memberships m where m.party_id = p.id);

  return jsonb_build_object(
    'status', 'deleted',
    'location_pings', v_pings,
    'messages', v_messages
  );
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_reads'
    ) then
      alter publication supabase_realtime add table public.message_reads;
    end if;
  end if;
end $$;
