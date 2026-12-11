-- Enforce the Platform Admin boundary: platform administration is limited
-- to tenant/company lifecycle controls, not tenant operational records.

drop policy if exists companies_update on public.companies;
create policy companies_update
on public.companies
for update
to authenticated
using (
  id = private.get_my_company_id()
  and private.get_my_role() = 'Super Admin'
)
with check (
  id = private.get_my_company_id()
  and private.get_my_role() = 'Super Admin'
);

-- Company deletion must go through the service-role cleanup workflow so
-- storage objects and Auth identities are cleaned up and tracked.
drop policy if exists companies_delete_platform_admin on public.companies;

-- Platform onboarding/invitation is performed by the authenticated server API.
-- Do not expose direct cross-tenant profile creation or deletion to Platform Admin.
drop policy if exists profiles_insert_platform_admin on public.profiles;
drop policy if exists profiles_delete_platform_admin on public.profiles;

drop policy if exists profiles_select_scoped on public.profiles;
create policy profiles_select_scoped
on public.profiles
for select
to authenticated
using (
  id = (select auth.uid())
  or company_id = (select private.get_my_company_id())
);

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin
on public.profiles
for update
to authenticated
using (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) = 'Super Admin'
  and id <> (select auth.uid())
  and is_platform_admin is not true
)
with check (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) = 'Super Admin'
  and id <> (select auth.uid())
  and is_platform_admin is not true
  and role in ('Customer Service', 'Finance', 'Freight', 'RFS', 'Operations', 'Unknown')
);

-- Platform Admin must not read or create tenant shipments/payments directly.
drop policy if exists shipments_select on public.shipments;
create policy shipments_select
on public.shipments
for select
to authenticated
using (company_id = (select private.get_my_company_id()));

drop policy if exists shipments_insert on public.shipments;
create policy shipments_insert
on public.shipments
for insert
to authenticated
with check (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) in ('Super Admin', 'Customer Service', 'Freight')
);

drop policy if exists payments_select on public.payments;
create policy payments_select
on public.payments
for select
to authenticated
using (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) in ('Super Admin', 'Customer Service', 'Finance', 'Freight')
);

drop policy if exists payments_insert on public.payments;
create policy payments_insert
on public.payments
for insert
to authenticated
with check (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) in ('Super Admin', 'Finance')
);

drop policy if exists audit_select_admin on public.audit_logs;
create policy audit_select_admin
on public.audit_logs
for select
to authenticated
using (
  company_id = (select private.get_my_company_id())
  and (select private.get_my_role()) = 'Super Admin'
);

-- Tenant document deletion is not a Platform Admin operation.
drop policy if exists docs_delete_platform_only on public.shipment_documents;

create or replace function private.get_shipment_financials_impl(p_shipment_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = pg_catalog, public, private
set row_security = off
as $function$
declare
  result jsonb;
  actor_role text := private.get_my_role();
  actor_company_id uuid := private.get_my_company_id();
begin
  if auth.uid() is null or actor_company_id is null or private.is_platform_admin() then
    raise exception 'An active tenant account is required'
      using errcode = '42501';
  end if;

  if coalesce(actor_role, '') not in (
    'Super Admin', 'Customer Service', 'Finance', 'Freight'
  ) then
    raise exception 'Insufficient permissions to view shipment financial details'
      using errcode = '42501';
  end if;

  select jsonb_build_object(
    'rate', s.rate,
    'agreed_amount', s.agreed_amount,
    'currency', s.currency
  )
  into result
  from public.shipments s
  where s.id = p_shipment_id
    and s.company_id = actor_company_id
  limit 1;

  return result;
end;
$function$;