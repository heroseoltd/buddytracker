-- Allow at_camp so intentional stops pause no-movement check-in.
alter table public.memberships drop constraint if exists memberships_status_check;

alter table public.memberships
  add constraint memberships_status_check
  check (
    status is null
    or status in ('resting', 'at_camp', 'going_ahead', 'turning_back')
  );
