-- Publish SOS acknowledgements for live ack fan-out (no party_id column;
-- clients filter by known sos_event ids).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'sos_acknowledgements'
  ) then
    alter publication supabase_realtime add table public.sos_acknowledgements;
  end if;
end $$;
