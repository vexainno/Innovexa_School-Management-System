// POST /functions/v1/student-sign-in   { student_no, password }
//
// Students sign in with their student number; they do not need an email
// address. The student number is resolved to the auth user on the server,
// the password is checked by Supabase Auth, and only session tokens are
// returned (the browser then calls supabase.auth.setSession()).
//
// Every failure returns the same generic message, so the endpoint does not
// reveal which student numbers exist. Failures are throttled per student
// number (10 per 15 minutes) in addition to Supabase Auth's own limits.
import { adminClient, anonClient } from '../_shared/clients.ts';
import { fail, handler, json, readJson } from '../_shared/http.ts';

const GENERIC = 'Invalid student number or password.';

Deno.serve(handler(async (req) => {
  const body = await readJson<{ student_no?: unknown; password?: unknown }>(req);
  const studentNo = typeof body?.student_no === 'string' ? body.student_no.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!studentNo || studentNo.length > 64 || !password || password.length > 256) {
    return fail(req, 400, 'invalid_request', 'Enter your student number and password.');
  }

  const admin = adminClient();

  const { data: allowed, error: throttleError } = await admin.rpc('sign_in_allowed', {
    p_identifier: studentNo, p_flow: 'student_sign_in',
  });
  if (throttleError) throw throttleError;
  if (!allowed) {
    return fail(req, 429, 'too_many_attempts', 'Too many attempts. Wait 15 minutes or ask the school office for help.');
  }

  const record = (succeeded: boolean) =>
    admin.rpc('record_sign_in_attempt', { p_identifier: studentNo, p_flow: 'student_sign_in', p_succeeded: succeeded });

  const { data: profileId, error: resolveError } = await admin.rpc('resolve_student_login', { p_student_no: studentNo });
  if (resolveError) throw resolveError;
  if (!profileId) {
    await record(false);
    return fail(req, 401, 'invalid_credentials', GENERIC);
  }

  const { data: userData, error: userError } = await admin.auth.admin.getUserById(profileId as string);
  if (userError || !userData.user?.email) {
    await record(false);
    return fail(req, 401, 'invalid_credentials', GENERIC);
  }

  const { data: signIn, error: signInError } = await anonClient().auth.signInWithPassword({
    email: userData.user.email,
    password,
  });
  if (signInError || !signIn.session) {
    await record(false);
    return fail(req, 401, 'invalid_credentials', GENERIC);
  }

  await record(true);
  const s = signIn.session;
  return json(req, 200, {
    session: {
      access_token: s.access_token,
      refresh_token: s.refresh_token,
      expires_in: s.expires_in,
      expires_at: s.expires_at,
      token_type: s.token_type,
    },
  });
}));
