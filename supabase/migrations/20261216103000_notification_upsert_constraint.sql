-- PostgREST on_conflict inference cannot target a partial unique index.
drop index if exists public.notifications_event_role_unique_idx;
create unique index if not exists notifications_event_role_unique_idx
  on public.notifications(event_id, role_target);
