-- Durable, retryable cleanup for permanently deleted tenant companies.
-- The tenant rows are removed atomically; storage objects and Auth identities are
-- cleaned up by the server using the service-role APIs and tracked in this job table.

create table if not exists private.company_deletion_jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  company_name text not null,
  initiated_by uuid not null,
  auth_user_ids uuid[] not null default '{}'::uuid[],
  status text not null default 'processing'
    check (status in ('processing', 'pending', 'failed', 'completed')),
  last_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);

revoke all on table private.company_deletion_jobs from public, anon, authenticated;

create or replace function public.begin_company_deletion(
  p_company_id uuid,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private, public
as $function$
declare
  v_company_name text;
  v_user_ids uuid[];
  v_job private.company_deletion_jobs;
begin
  if p_actor_id is null or not exists (
    select 1 from public.profiles
    where id = p_actor_id and is_platform_admin is true
  ) then
    raise exception 'Platform administrator authorization required'
      using errcode = '42501';
  end if;

  select name into v_company_name
  from public.companies
  where id = p_company_id
  for update;

  if not found then
    raise exception 'Company not found' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(id), '{}'::uuid[])
  into v_user_ids
  from public.profiles
  where company_id = p_company_id;

  insert into private.company_deletion_jobs (
    company_id, company_name, initiated_by, auth_user_ids, status
  )
  values (
    p_company_id, v_company_name, p_actor_id, v_user_ids, 'processing'
  )
  returning * into v_job;

  -- Existing tenant foreign keys use ON DELETE CASCADE. This transaction
  -- removes the company's operational data and profiles as one atomic unit.
  delete from public.companies where id = p_company_id;

  return jsonb_build_object(
    'id', v_job.id,
    'company_id', v_job.company_id,
    'company_name', v_job.company_name,
    'auth_user_ids', to_jsonb(v_job.auth_user_ids),
    'status', v_job.status,
    'last_error', v_job.last_error,
    'created_at', v_job.created_at
  );
end;
$function$;

create or replace function public.claim_company_deletion(p_job_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, private
as $function$
declare
  v_job private.company_deletion_jobs;
begin
  select * into v_job
  from private.company_deletion_jobs
  where id = p_job_id
  for update;

  if not found or v_job.status = 'completed' then
    return null;
  end if;

  if v_job.status = 'processing'
     and v_job.updated_at > now() - interval '10 minutes' then
    return null;
  end if;

  update private.company_deletion_jobs
  set status = 'processing', last_error = null, updated_at = now()
  where id = p_job_id
  returning * into v_job;

  return jsonb_build_object(
    'id', v_job.id,
    'company_id', v_job.company_id,
    'company_name', v_job.company_name,
    'auth_user_ids', to_jsonb(v_job.auth_user_ids),
    'status', v_job.status,
    'last_error', v_job.last_error,
    'created_at', v_job.created_at
  );
end;
$function$;

create or replace function public.finish_company_deletion(
  p_job_id uuid,
  p_error text default null
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, private
as $function$
begin
  update private.company_deletion_jobs
  set
    status = case when p_error is null then 'completed' else 'failed' end,
    last_error = p_error,
    updated_at = now(),
    completed_at = case when p_error is null then now() else null end
  where id = p_job_id
    and status <> 'completed';

  if not found then
    raise exception 'Company deletion job not found or already completed'
      using errcode = 'P0002';
  end if;
end;
$function$;

create or replace function public.list_company_deletion_jobs()
returns jsonb
language sql
security definer
set search_path = pg_catalog, private
as $function$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', id,
        'company_id', company_id,
        'company_name', company_name,
        'status', status,
        'last_error', last_error,
        'created_at', created_at
      ) order by created_at desc
    ),
    '[]'::jsonb
  )
  from private.company_deletion_jobs
  where status in ('pending', 'failed')
     or (status = 'processing' and updated_at <= now() - interval '10 minutes');
$function$;

revoke all on function public.begin_company_deletion(uuid, uuid) from public, anon, authenticated;
revoke all on function public.claim_company_deletion(uuid) from public, anon, authenticated;
revoke all on function public.finish_company_deletion(uuid, text) from public, anon, authenticated;
revoke all on function public.list_company_deletion_jobs() from public, anon, authenticated;

grant execute on function public.begin_company_deletion(uuid, uuid) to service_role;
grant execute on function public.claim_company_deletion(uuid) to service_role;
grant execute on function public.finish_company_deletion(uuid, text) to service_role;
grant execute on function public.list_company_deletion_jobs() to service_role;
