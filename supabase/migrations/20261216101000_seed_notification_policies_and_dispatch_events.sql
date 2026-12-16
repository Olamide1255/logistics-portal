-- Default milestone policies and asynchronous dispatch into the existing notify Edge Function.

insert into public.notification_policies(company_id, event_type, target_role, channels, match_conditions)
select c.id, 'shipment.stage_changed', v.target_role,
       array['in_app','push','email']::text[], v.conditions
from public.companies c
cross join (values
  ('Freight', '{"current_status":"Registered"}'::jsonb),
  ('RFS', '{"current_status":"Booked"}'::jsonb),
  ('RFS', '{"current_status":"Picked Up"}'::jsonb),
  ('RFS', '{"current_status":"Picked Up"}'::jsonb),
  ('Operations', '{"current_status":"Handed to Ops"}'::jsonb),
  ('Operations', '{"current_status":"Export Cleared"}'::jsonb),
  ('RFS', '{"current_status":"Handed to Airline"}'::jsonb),
  ('Operations', '{"current_status":"Export Cleared"}'::jsonb),
  ('RFS', '{"current_status":"Handed to Airline"}'::jsonb),
  ('Customer Service', '{"current_status":"Delivered"}'::jsonb)
) as v(target_role, conditions)
on conflict do nothing;

insert into public.notification_policies(company_id, event_type, target_role, channels, match_conditions)
select c.id, 'shipment.payment_changed', v.target_role,
       array['in_app','push','email']::text[], v.conditions
from public.companies c
cross join (values
  ('Finance', '{"payment_status":"Pending"}'::jsonb),
  ('Freight', '{"payment_status":"Approved"}'::jsonb)
) as v(target_role, conditions)
on conflict do nothing;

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

  insert into public.notification_policies(company_id, event_type, target_role, channels, match_conditions)
  values
    (new.id, 'shipment.stage_changed', 'Freight', array['in_app','push','email'], '{"current_status":"Registered"}'),
    (new.id, 'shipment.stage_changed', 'RFS', array['in_app','push','email'], '{"current_status":"Booked"}'),
    (new.id, 'shipment.stage_changed', 'RFS', array['in_app','push','email'], '{"current_status":"Picked Up"}'),
    (new.id, 'shipment.stage_changed', 'Operations', array['in_app','push','email'], '{"current_status":"Handed to Ops"}'),
    (new.id, 'shipment.stage_changed', 'Operations', array['in_app','push','email'], '{"current_status":"Export Cleared"}'),
    (new.id, 'shipment.stage_changed', 'RFS', array['in_app','push','email'], '{"current_status":"Handed to Airline"}'),
    (new.id, 'shipment.stage_changed', 'Customer Service', array['in_app','push','email'], '{"current_status":"Delivered"}'),
    (new.id, 'shipment.payment_changed', 'Finance', array['in_app','push','email'], '{"payment_status":"Pending"}'),
    (new.id, 'shipment.payment_changed', 'Freight', array['in_app','push','email'], '{"payment_status":"Approved"}')
  on conflict do nothing;
  return new;
end;
$$;

-- Reuse the existing Vault webhook secret and notify_function_url secret.
-- Delivery is asynchronous; a missing endpoint never rolls back a shipment update.
create or replace function private.dispatch_notification_event()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public, private, vault, net
as $$
declare
  v_secret text;
  v_url text;
begin
  select decrypted_secret into v_secret
  from vault.decrypted_secrets where name = 'logiflow_webhook_secret';
  select decrypted_secret into v_url
  from vault.decrypted_secrets where name = 'notify_function_url';

  if v_secret is null or v_url is null then
    raise warning 'Operations event dispatcher is not configured; event % remains in the outbox.', new.id;
    return new;
  end if;

  begin
    perform net.http_post(
      url := v_url,
      body := jsonb_build_object(
        'type', 'INSERT',
        'table', 'notification_events',
        'schema', 'public',
        'record', to_jsonb(new)
      ),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || v_secret
      ),
      timeout_milliseconds := 5000
    );
  exception when others then
    raise warning 'Operations event dispatch failed for %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;

drop trigger if exists dispatch_notification_event_trigger on public.notification_events;
create trigger dispatch_notification_event_trigger
after insert on public.notification_events
for each row execute function private.dispatch_notification_event();

notify pgrst, 'reload schema';
