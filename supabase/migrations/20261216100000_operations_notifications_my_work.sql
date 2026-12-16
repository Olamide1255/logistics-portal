-- Unified operations events, role workflow ownership, assignments and delivery audit.
-- Event rows are inserted in the same transaction as shipment status changes.

create table if not exists public.workflow_stage_ownership (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  stage_key text not null,
  owner_role text not null check (owner_role in ('Super Admin','Customer Service','Finance','Freight','RFS','Operations')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, stage_key)
);

create table if not exists public.notification_policies (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  event_type text not null,
  target_role text not null check (target_role in ('ALL','Super Admin','Customer Service','Finance','Freight','RFS','Operations')),
  channels text[] not null default array['in_app','push','email']::text[],
  match_conditions jsonb not null default '{}'::jsonb,
  is_enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (company_id, event_type, target_role, match_conditions),
  check (channels <@ array['in_app','push','email']::text[]),
  check (array['in_app']::text[] <@ channels)
);

create table if not exists public.shipment_assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  shipment_id uuid not null,
  assigned_to uuid references auth.users(id) on delete set null,
  assigned_role text not null check (assigned_role in ('Super Admin','Customer Service','Finance','Freight','RFS','Operations')),
  assigned_by uuid not null references auth.users(id),
  due_at timestamptz,
  status text not null default 'pending' check (status in ('pending','in_progress','completed','cancelled')),
  completion_note text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint shipment_assignments_shipment_company_fkey
    foreign key (shipment_id, company_id) references public.shipments(id, company_id) on delete cascade,
  check (completion_note is null or length(completion_note) <= 2000),
  check ((status = 'completed') = (completed_at is not null))
);

create index if not exists shipment_assignments_company_status_due_idx
  on public.shipment_assignments(company_id, status, due_at);
create index if not exists shipment_assignments_assignee_status_idx
  on public.shipment_assignments(assigned_to, status, due_at);
create index if not exists workflow_stage_ownership_company_active_idx
  on public.workflow_stage_ownership(company_id, is_active, stage_key);
create index if not exists notification_policies_company_event_idx
  on public.notification_policies(company_id, event_type, is_enabled);

create table if not exists public.notification_events (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  event_type text not null,
  aggregate_type text not null default 'shipment',
  aggregate_id uuid not null,
  dedupe_key text not null unique,
  payload jsonb not null default '{}'::jsonb,
  status text not null default 'pending' check (status in ('pending','processing','processed','failed')),
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  last_error text,
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
alter table public.notifications add column if not exists event_id uuid references public.notification_events(id) on delete set null;
alter table public.notifications add column if not exists push_delivery_enabled boolean not null default true;

-- Existing notification producers retain push delivery by default. The policy engine can opt out per event.
create or replace function private.notify_on_notification_insert()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private, vault, net
as $function$
declare
  v_secret text;
  v_url text;
begin
  if new.push_delivery_enabled is false then
    return new;
  end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'logiflow_webhook_secret';
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_function_url';
  if v_secret is null or v_url is null then
    raise warning 'Notification webhook configuration is missing; push delivery was skipped.';
    return new;
  end if;
  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object('type','INSERT','table','notifications','schema','public','record',to_jsonb(new),'old_record',null),
      headers := jsonb_build_object('Content-Type','application/json','Authorization','Bearer ' || v_secret),
      timeout_milliseconds := 5000
    );
  exception when others then
    raise warning 'Notification push dispatch failed: %', SQLERRM;
  end;
  return new;
end;
$function$;
create index if not exists notifications_event_id_idx on public.notifications(event_id);

create index if not exists notification_events_pending_idx
  on public.notification_events(status, next_attempt_at, created_at)
  where status in ('pending','failed');

create table if not exists public.notification_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.notification_events(id) on delete cascade,
  notification_id uuid references public.notifications(id) on delete set null,
  company_id uuid not null references public.companies(id) on delete cascade,
  channel text not null check (channel in ('in_app','push','email')),
  target_role text,
  target_user_id uuid references auth.users(id) on delete set null,
  status text not null check (status in ('queued','sent','failed','skipped')),
  provider_message_id text,
  error_message text,
  attempts integer not null default 0,
  created_at timestamptz not null default now(),
  delivered_at timestamptz
);
create index if not exists notification_delivery_logs_event_idx
  on public.notification_delivery_logs(event_id, channel, created_at desc);

-- Seed editable ownership defaults matching the existing enforced workflow.
insert into public.workflow_stage_ownership(company_id, stage_key, owner_role)
select c.id, v.stage_key, v.owner_role
from public.companies c
cross join (values
  ('payment_pending','Finance'),
  ('Registered','Freight'),
  ('Booked','RFS'),
  ('Picked Up','RFS'),
  ('Handed to Ops','Operations'),
  ('Export Cleared','Operations'),
  ('Handed to Airline','RFS')
) as v(stage_key, owner_role)
on conflict (company_id, stage_key) do nothing;

-- New tenants receive the same editable baseline workflow.
create or replace function private.seed_company_workflow_defaults()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
begin
  insert into public.workflow_stage_ownership(company_id, stage_key, owner_role)
  values
    (new.id, 'payment_pending', 'Finance'),
    (new.id, 'Registered', 'Freight'),
    (new.id, 'Booked', 'RFS'),
    (new.id, 'Picked Up', 'RFS'),
    (new.id, 'Handed to Ops', 'Operations'),
    (new.id, 'Export Cleared', 'Operations'),
    (new.id, 'Handed to Airline', 'RFS')
  on conflict (company_id, stage_key) do nothing;
  return new;
end;
$$;

drop trigger if exists seed_company_workflow_defaults_trigger on public.companies;
create trigger seed_company_workflow_defaults_trigger
after insert on public.companies
for each row execute function private.seed_company_workflow_defaults();

alter table public.profiles add column if not exists email_notifications boolean not null default true;

-- Durable outbox: status changes are captured transactionally, with an idempotency key.
create or replace function private.capture_shipment_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $$
declare
  v_event_type text;
  v_dedupe_key text;
begin
  if new.current_status is distinct from old.current_status then
    v_event_type := 'shipment.stage_changed';
    v_dedupe_key := 'shipment:' || new.id::text || ':status:' ||
      coalesce(old.current_status, 'null') || '>' ||
      coalesce(new.current_status, 'null') || ':' ||
      to_char(clock_timestamp() at time zone 'utc', 'YYYYMMDDHH24MISSMS');
    insert into public.notification_events(company_id, event_type, aggregate_type, aggregate_id, dedupe_key, payload)
    values (
      new.company_id, v_event_type, 'shipment', new.id, v_dedupe_key,
      jsonb_build_object(
        'shipment_id', new.id,
        'awb_number', new.awb_number,
        'previous_status', old.current_status,
        'current_status', new.current_status,
        'payment_status', new.payment_status
      )
    ) on conflict (dedupe_key) do nothing;
  end if;

  if new.payment_status is distinct from old.payment_status then
    v_dedupe_key := 'shipment:' || new.id::text || ':payment:' ||
      coalesce(old.payment_status, 'null') || '>' ||
      coalesce(new.payment_status, 'null') || ':' ||
      to_char(clock_timestamp() at time zone 'utc', 'YYYYMMDDHH24MISSMS');
    insert into public.notification_events(company_id, event_type, aggregate_type, aggregate_id, dedupe_key, payload)
    values (
      new.company_id, 'shipment.payment_changed', 'shipment', new.id, v_dedupe_key,
      jsonb_build_object(
        'shipment_id', new.id,
        'awb_number', new.awb_number,
        'previous_payment_status', old.payment_status,
        'payment_status', new.payment_status,
        'current_status', new.current_status
      )
    ) on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists capture_shipment_workflow_event_trigger on public.shipments;
create trigger capture_shipment_workflow_event_trigger
after update of current_status, payment_status on public.shipments
for each row execute function private.capture_shipment_workflow_event();

-- New shipments also enter the event pipeline so the first role queue and payment queue are notified.
create or replace function private.capture_new_shipment_workflow_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
begin
  insert into public.notification_events(company_id, event_type, aggregate_type, aggregate_id, dedupe_key, payload)
  values (
    new.company_id, 'shipment.stage_changed', 'shipment', new.id,
    'shipment:' || new.id::text || ':created:stage',
    jsonb_build_object(
      'shipment_id', new.id,
      'awb_number', new.awb_number,
      'previous_status', null,
      'current_status', new.current_status,
      'payment_status', new.payment_status
    )
  ) on conflict (dedupe_key) do nothing;

  if coalesce(new.payment_status, 'Pending') = 'Pending' then
    insert into public.notification_events(company_id, event_type, aggregate_type, aggregate_id, dedupe_key, payload)
    values (
      new.company_id, 'shipment.payment_changed', 'shipment', new.id,
      'shipment:' || new.id::text || ':created:payment',
      jsonb_build_object(
        'shipment_id', new.id,
        'awb_number', new.awb_number,
        'previous_payment_status', null,
        'payment_status', new.payment_status,
        'current_status', new.current_status
      )
    ) on conflict (dedupe_key) do nothing;
  end if;
  return new;
end;
$function$;

drop trigger if exists capture_new_shipment_workflow_event_trigger on public.shipments;
create trigger capture_new_shipment_workflow_event_trigger
after insert on public.shipments
for each row execute function private.capture_new_shipment_workflow_event();

-- Tenant-scoped access to work and configuration. Platform Admin is excluded by company_id checks.
alter table public.workflow_stage_ownership enable row level security;
alter table public.notification_policies enable row level security;
alter table public.shipment_assignments enable row level security;
alter table public.notification_events enable row level security;
alter table public.notification_delivery_logs enable row level security;

drop policy if exists workflow_stage_ownership_select_tenant on public.workflow_stage_ownership;
create policy workflow_stage_ownership_select_tenant on public.workflow_stage_ownership
for select to authenticated
using (company_id = private.get_my_company_id() and not private.is_platform_admin());

drop policy if exists workflow_stage_ownership_manage_super_admin on public.workflow_stage_ownership;
create policy workflow_stage_ownership_manage_super_admin on public.workflow_stage_ownership
for all to authenticated
using (company_id = private.get_my_company_id() and private.get_my_role() = 'Super Admin' and not private.is_platform_admin())
with check (company_id = private.get_my_company_id() and private.get_my_role() = 'Super Admin' and not private.is_platform_admin());

drop policy if exists notification_policies_manage_super_admin on public.notification_policies;
create policy notification_policies_manage_super_admin on public.notification_policies
for all to authenticated
using (company_id = private.get_my_company_id() and private.get_my_role() = 'Super Admin' and not private.is_platform_admin())
with check (company_id = private.get_my_company_id() and private.get_my_role() = 'Super Admin' and not private.is_platform_admin());

drop policy if exists shipment_assignments_select_tenant on public.shipment_assignments;
create policy shipment_assignments_select_tenant on public.shipment_assignments
for select to authenticated
using (company_id = private.get_my_company_id() and not private.is_platform_admin());

drop policy if exists shipment_assignments_insert_authorized on public.shipment_assignments;
create policy shipment_assignments_insert_authorized on public.shipment_assignments
for insert to authenticated
with check (
  company_id = private.get_my_company_id()
  and not private.is_platform_admin()
  and assigned_by = auth.uid()
  and private.get_my_role() = 'Super Admin'
);

drop policy if exists shipment_assignments_update_authorized on public.shipment_assignments;
create policy shipment_assignments_update_authorized on public.shipment_assignments
for update to authenticated
using (
  company_id = private.get_my_company_id()
  and not private.is_platform_admin()
  and (private.get_my_role() = 'Super Admin' or assigned_to = auth.uid())
)
with check (
  company_id = private.get_my_company_id()
  and not private.is_platform_admin()
  and (private.get_my_role() = 'Super Admin' or assigned_to = auth.uid())
);

-- Assignees may complete their own work but cannot rewrite assignment ownership or scope.
create or replace function private.enforce_shipment_assignment_integrity()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private
as $function$
declare
  v_actor uuid := auth.uid();
  v_role text;
  v_company uuid;
begin
  if v_actor is null then
    if current_setting('request.jwt.claim.role', true) = 'service_role' then
      return new;
    end if;
    raise exception 'Assignment changes require an authenticated actor' using errcode = '42501';
  end if;

  select p.role, p.company_id into v_role, v_company
  from public.profiles p
  where p.id = v_actor and p.is_platform_admin is distinct from true;

  if v_company is null or v_company is distinct from old.company_id then
    raise exception 'Assignment must remain within the authenticated tenant' using errcode = '42501';
  end if;

  if v_role = 'Super Admin' then
    return new;
  end if;

  if old.assigned_to is distinct from v_actor
     or old.assigned_role is distinct from v_role
     or new.company_id is distinct from old.company_id
     or new.shipment_id is distinct from old.shipment_id
     or new.assigned_to is distinct from old.assigned_to
     or new.assigned_role is distinct from old.assigned_role
     or new.assigned_by is distinct from old.assigned_by
     or new.due_at is distinct from old.due_at then
    raise exception 'Employees may update only the status and completion note of their own assignments' using errcode = '42501';
  end if;

  if old.status = 'completed' or new.status not in ('in_progress','completed') then
    raise exception 'This assignment status transition is not allowed' using errcode = '42501';
  end if;

  if new.status = 'completed' then
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$function$;

drop trigger if exists enforce_shipment_assignment_integrity_trigger on public.shipment_assignments;
create trigger enforce_shipment_assignment_integrity_trigger
before update on public.shipment_assignments
for each row execute function private.enforce_shipment_assignment_integrity();

-- Outbox and delivery details are backend-only; no tenant or platform client access.
revoke all on public.notification_events from anon, authenticated;
revoke all on public.notification_delivery_logs from anon, authenticated;
grant all on public.notification_events to service_role;
grant all on public.notification_delivery_logs to service_role;

grant select on public.workflow_stage_ownership to authenticated;
grant select, insert, update, delete on public.workflow_stage_ownership to authenticated;
grant select, insert, update, delete on public.notification_policies to authenticated;
grant select, insert, update on public.shipment_assignments to authenticated;

notify pgrst, 'reload schema';
