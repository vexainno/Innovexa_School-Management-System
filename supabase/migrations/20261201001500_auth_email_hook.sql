-- =====================================================================
-- Supabase Auth "Send Email" hook: suppress every Auth email.
--
-- Recovery in InnosysEdu is staff-controlled (one-time codes), not by
-- email. Without this hook, Auth's /recover endpoint tried to email
-- internal student addresses (undeliverable) and answered 500 for an
-- existing address but 200 for an unknown one: an existence oracle.
-- With the hook, every request gets the same answer, nothing is sent,
-- and email-change confirmations can never complete, so a login cannot
-- be moved to an address someone else controls.
--
-- Each suppressed email is audited. When the school approves an email
-- provider, this is the single place to allow specific emails for staff.
--
-- Enabled in supabase/config.toml ([auth.hook.send_email]) and, for hosted
-- projects, under Authentication → Hooks (see docs/deployment/new-school.md).
-- =====================================================================

create or replace function public.hook_send_email(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := nullif(event -> 'user' ->> 'id', '')::uuid;
begin
  perform private.write_audit(
    'auth_email.suppressed',
    'auth_users',
    v_user,
    null,
    null,
    jsonb_build_object('email_action_type', event -> 'email_data' ->> 'email_action_type')
  );
  return '{}'::jsonb;
end;
$$;

revoke execute on function public.hook_send_email(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.hook_send_email(jsonb) to supabase_auth_admin;
