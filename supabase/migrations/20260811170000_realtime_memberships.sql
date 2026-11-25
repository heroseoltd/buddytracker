-- Membership joins must fan out live so hosts see new buddies without a refresh.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'memberships'
  ) then
    alter publication supabase_realtime add table public.memberships;
  end if;
end $$;
