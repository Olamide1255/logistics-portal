-- Resolve Resend credentials from Supabase Vault at runtime.
-- The RPC is service-role only; no tenant or browser client can retrieve the secret.

create or replace function public.get_resend_delivery_config()
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog, public, vault
as $resend_config$
declare
  v_api_key text;
  v_from_email text;
begin
  select decrypted_secret into v_api_key
  from vault.decrypted_secrets where name = 'resend_api_key';
  select decrypted_secret into v_from_email
  from vault.decrypted_secrets where name = 'resend_from_email';

  return jsonb_build_object(
    'api_key', v_api_key,
    'from_email', v_from_email
  );
end;
$resend_config$;

revoke all on function public.get_resend_delivery_config() from public, anon, authenticated;
grant execute on function public.get_resend_delivery_config() to service_role;
