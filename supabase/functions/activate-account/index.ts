// POST /functions/v1/activate-account
//   { identifier: <student number or email>, code: 'ABCDE-FGHJK', new_password }
//
// Redeems a one-time activation or recovery code issued by school staff and
// sets the account's password. Codes expire, are single-use and lock after
// five wrong attempts; failures are also throttled per identifier.
// After a successful redemption every existing session is revoked.
import { adminClient } from '../_shared/clients.ts';
import { fail, handler, json, readJson } from '../_shared/http.ts';

const GENERIC = 'The code is not valid. Check it, or ask the school office for a new one.';

function passwordProblem(password: string): string | null {
  if (password.length < 10) return 'Use at least 10 characters.';
  if (password.length > 128) return 'Use at most 128 characters.';
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) return 'Use both letters and numbers.';
  return null;
}

Deno.serve(handler(async (req) => {
  const body = await readJson<{ identifier?: unknown; code?: unknown; new_password?: unknown }>(req);
  const identifier = typeof body?.identifier === 'string' ? body.identifier.trim() : '';
  const code = typeof body?.code === 'string' ? body.code.trim() : '';
  const newPassword = typeof body?.new_password === 'string' ? body.new_password : '';
  if (!identifier || identifier.length > 254 || !code || code.length > 32) {
    return fail(req, 400, 'invalid_request', 'Enter your student number or email and the code you were given.');
  }
  const problem = passwordProblem(newPassword);
  if (problem) return fail(req, 400, 'weak_password', problem);

  const admin = adminClient();
  const { data: allowed, error: throttleError } = await admin.rpc('sign_in_allowed', {
    p_identifier: identifier, p_flow: 'activation',
  });
  if (throttleError) throw throttleError;
  if (!allowed) return fail(req, 429, 'too_many_attempts', 'Too many attempts. Wait 15 minutes or ask the school office.');

  const record = (succeeded: boolean) =>
    admin.rpc('record_sign_in_attempt', { p_identifier: identifier, p_flow: 'activation', p_succeeded: succeeded });

  const resolver = identifier.includes('@')
    ? admin.rpc('resolve_email_login', { p_email: identifier })
    : admin.rpc('resolve_student_login', { p_student_no: identifier });
  const { data: profileId, error: resolveError } = await resolver;
  if (resolveError) throw resolveError;
  if (!profileId) {
    await record(false);
    return fail(req, 400, 'invalid_code', GENERIC);
  }

  const { data: redeemed, error: redeemError } = await admin.rpc('redeem_activation_code', {
    p_profile_id: profileId, p_code: code,
  });
  if (redeemError) throw redeemError;
  if (!redeemed) {
    await record(false);
    return fail(req, 400, 'invalid_code', GENERIC);
  }

  const { error: updateError } = await admin.auth.admin.updateUserById(profileId as string, { password: newPassword });
  if (updateError) {
    // The code is already consumed; staff must issue a new one. Report clearly.
    return fail(req, 400, 'password_rejected', 'The password was not accepted. Ask the school office for a new code.');
  }

  const { error: revokeError } = await admin.rpc('revoke_user_sessions', { p_profile_id: profileId });
  if (revokeError) throw revokeError;

  await record(true);
  return json(req, 200, { activated: true });
}));
