// POST /functions/v1/invite-user   (requires the caller's session)
//   { account_type: 'staff' | 'student' | 'guardian', record_id: uuid, email?: string }
//
// Creates a login for an existing staff/student/guardian record and returns
// a one-time activation code (shown once to the staff member, who hands it
// to the person). Public sign-up is disabled; this is the only way accounts
// are created.
//
// Authorization: users.manage for any account; student.register may invite
// students and guardians. The activation code is issued through the
// caller's own session, so the database re-checks permission and audits it.
import { adminClient, callerAccess, userClient } from '../_shared/clients.ts';
import { fail, handler, json, readJson } from '../_shared/http.ts';

type AccountType = 'staff' | 'student' | 'guardian';

const TABLE: Record<AccountType, string> = { staff: 'staff', student: 'students', guardian: 'guardians' };
const DEFAULT_ROLE: Record<AccountType, string | null> = { staff: null, student: 'student', guardian: 'parent' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

Deno.serve(handler(async (req) => {
  const caller = userClient(req);
  if (!caller) return fail(req, 401, 'not_authenticated', 'Sign in required');
  const access = await callerAccess(caller);
  if (!access || access.profile.status !== 'active') return fail(req, 401, 'not_authenticated', 'Sign in required');

  const body = await readJson<{ account_type?: string; record_id?: string; email?: string }>(req);
  const type = body?.account_type as AccountType;
  const recordId = body?.record_id ?? '';
  if (!(type in TABLE) || !UUID.test(recordId)) {
    return fail(req, 400, 'invalid_request', 'account_type and record_id are required');
  }

  const can = access.permissions.includes('users.manage') ||
    (type !== 'staff' && access.permissions.includes('student.register'));
  if (!can) return fail(req, 403, 'forbidden', 'You do not have permission to create this account');

  const admin = adminClient();
  // Students have no email column: they sign in with their student number.
  const columns = type === 'student' ? 'id, profile_id, first_name, last_name' : 'id, profile_id, first_name, last_name, email';
  const { data, error: personError } = await admin
    .from(TABLE[type])
    .select(columns)
    .eq('id', recordId)
    .maybeSingle();
  const person = data as { profile_id: string | null; first_name: string; last_name: string; email?: string | null } | null;
  if (personError) throw personError;
  if (!person) return fail(req, 404, 'not_found', 'Record not found');
  if (person.profile_id) return fail(req, 409, 'already_has_account', 'This person already has an account');

  // Students get an internal address they never see or use; others sign in by email.
  let email: string;
  if (type === 'student') {
    email = `${crypto.randomUUID()}@students.internal.invalid`;
  } else {
    email = (body?.email ?? person.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email)) return fail(req, 400, 'email_required', 'A valid email address is required');
  }

  const displayName = `${person.first_name} ${person.last_name}`.trim();
  const randomPassword = crypto.randomUUID() + crypto.randomUUID(); // replaced at activation
  const { data: created, error: createError } = await admin.auth.admin.createUser({
    email,
    password: randomPassword,
    email_confirm: true,
    app_metadata: { account_type: type, display_name: displayName, status: 'invited' },
  });
  if (createError || !created.user) {
    const duplicate = createError?.message?.toLowerCase().includes('already');
    return fail(req, duplicate ? 409 : 400, duplicate ? 'email_in_use' : 'create_failed',
      duplicate ? 'That email address already has an account' : 'The account could not be created');
  }
  const profileId = created.user.id;

  try {
    const { error: linkError } = await admin.from(TABLE[type]).update({ profile_id: profileId }).eq('id', recordId).is('profile_id', null);
    if (linkError) throw linkError;

    const roleKey = DEFAULT_ROLE[type];
    if (roleKey) {
      const { data: role, error: roleError } = await admin.from('roles').select('id').eq('key', roleKey).single();
      if (roleError) throw roleError;
      const { error: grantError } = await admin.from('user_roles')
        .insert({ profile_id: profileId, role_id: role.id, granted_by: access.profile.id });
      if (grantError) throw grantError;
    }

    const { data: code, error: codeError } = await caller.rpc('issue_activation_code', {
      p_profile_id: profileId, p_purpose: 'activation', p_valid_hours: 72,
    });
    if (codeError) throw codeError;

    return json(req, 201, { profile_id: profileId, activation: code });
  } catch (err) {
    // Roll back the half-created account so the record can be invited again.
    await admin.from(TABLE[type]).update({ profile_id: null }).eq('profile_id', profileId);
    await admin.auth.admin.deleteUser(profileId);
    throw err;
  }
}));
