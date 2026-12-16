-- Durable recovery for notification outbox events.
-- Requires pg_net (already enabled) and the Supabase-supported pg_cron extension.

alter table public.notification_events
  add column if not exists updated_at timestamptz not null default now();

create unique index if not exists notifications_event_role_unique_idx
  on public.notifications(event_id, role_target)
  where event_id is not null;

create extension if not exists pg_cron with schema pg_catalog;

create or replace function private.dispatch_due_notification_events()
returns integer
language plpgsql
security definer
set search_path = pg_catalog, public, private, vault, net
as $recovery$
declare
  v_secret text;
  v_url text;
  v_event record;
  v_count integer := 0;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'logiflow_webhook_secret';
  select decrypted_secret into v_url
  from vault.decrypted_secrets where name = 'notify_function_url';

  if v_secret is null or v_url is null then
    raise warning 'Notification recovery is not configured; due events remain in the outbox.';
    return 0;
  end if;

  -- Recover workers that crashed after claiming an event.
  update public.notification_events
  set status = 'failed',
      last_error = coalesce(last_error, 'Worker lease expired; event returned to retry queue.'),
      next_attempt_at = now(),
      updated_at = now()
  where status = 'processing'
    and updated_at < now() - interval '10 minutes'
    and attempts < 5;

  for v_event in
    select id, company_id, event_type, aggregate_type, aggregate_id, payload,
           status, attempts, next_attempt_at, dedupe_key
    from public.notification_events
    where status in ('pending','failed')
      and next_attempt_at <= now()
      and attempts < 5
    order by created_at
    limit 50
  loop
    begin
      perform net.http_post(
        url := v_url,
        body := jsonb_build_object(
          'type', 'INSERT',
          'table', 'notification_events',
          'schema', 'public',
          'record', to_jsonb(v_event)
        ),
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'Authorization', 'Bearer ' || v_secret
        ),
        timeout_milliseconds := 5000
      );
      v_count := v_count + 1;
    exception when others then
      update public.notification_events
      set last_error = left(SQLERRM, 2000),
          next_attempt_at = now() + interval '1 minute',
          updated_at = now()
      where id = v_event.id;
    end;
  end loop;

  return v_count;
end;
$recovery$;

revoke all on function private.dispatch_due_notification_events() from public, anon, authenticated;

select cron.unschedule(jobid)
from cron.job
where jobname = 'logiflow-notification-outbox-retry';

select cron.schedule(
  'logiflow-notification-outbox-retry',
  '* * * * *',
  'select private.dispatch_due_notification_events();'
);

notify pgrst, 'reload schema';
