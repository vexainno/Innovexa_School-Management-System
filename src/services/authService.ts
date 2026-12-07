import type { Role, User } from '@/types';
import { ROLE_TITLES } from '@/config/navigation';
import type { Account } from '@/store/types';
import { actions, getSchool } from '@/store/store';
import { hashPassword, newSalt, passwordProblem } from './passwords';

type Result = { user: User | null; error?: string };

/** Frontend contract. The real sign-in integration implements this without changing the screens. */
export interface AuthService {
  signIn(email: string, password: string): Promise<Result>;
  activate(email: string, code: string, password: string): Promise<Result>;
  setupPlatformAdmin(setupCode: string, name: string, email: string, password: string): Promise<Result>;
  needsSetup(): boolean;
  setupAvailable(): boolean;
  getBySession(session: string): User | undefined;
  sessionFor(user: User): string;
  changePassword(user: User, current: string, next: string): Promise<{ ok: boolean; error?: string }>;
}

const COLORS: Partial<Record<Role, string>> = { student: 'bg-accent-500', parent: 'bg-success-600', super_admin: 'bg-navy-800' };
const WRONG = 'The email or password is incorrect. Please try again.';

export function userFromAccount(a: Account): User {
  return {
    id: a.staffId ?? a.id,
    name: a.name,
    email: a.email,
    role: a.role,
    title: ROLE_TITLES[a.role],
    avatarColor: COLORS[a.role] ?? 'bg-navy-600',
    linkedStudentIds: a.studentIds.length ? a.studentIds : undefined,
  };
}

/* ----------------------------------------------------------------------------------------
 * Developer test accounts
 *
 * Innovexa's developers test with one private account per role. They are never shown in the
 * product. They exist only in builds where VITE_TEST_ACCOUNTS is set (development and staging);
 * a school's production deployment leaves it unset, so none of them can sign in there.
 * The setting holds password hashes only (PBKDF2), never passwords. Generate it with
 * `npm run test-accounts` (see README, "Developer test accounts").
 * -------------------------------------------------------------------------------------- */
interface TestAccount { email: string; name: string; role: Role; salt: string; hash: string }

const TEST_ACCOUNTS: TestAccount[] = (() => {
  const raw = import.meta.env.VITE_TEST_ACCOUNTS as string | undefined;
  if (!raw) return [];
  try {
    const list = JSON.parse(raw) as TestAccount[];
    return Array.isArray(list) ? list.filter((a) => a.email && a.role && a.salt && a.hash).map((a) => ({ ...a, email: a.email.toLowerCase() })) : [];
  } catch {
    return [];
  }
})();
const STAFF_ROLES: Role[] = ['principal', 'vice_principal', 'academic_officer', 'registrar', 'finance', 'dean', 'counselor', 'librarian', 'teacher'];

const testAccount = (email: string) => TEST_ACCOUNTS.find((a) => a.email === email.trim().toLowerCase());

/**
 * A test account works like a real one inside the school: staff test accounts appear in the staff
 * list (so classes can be assigned to the test teacher), and a test student or parent is linked
 * to records when the Registrar registers them with the same email address.
 */
function testUser(t: TestAccount): User {
  const linked = getSchool().accounts.find((a) => a.email === t.email);
  const id = `test-${t.role}`;
  if (STAFF_ROLES.includes(t.role)) actions.ensureStaffRecord({ id, name: t.name, email: t.email, role: t.role, position: ROLE_TITLES[t.role] });
  return {
    id: linked?.staffId ?? id,
    name: t.name,
    email: t.email,
    role: t.role,
    title: ROLE_TITLES[t.role],
    avatarColor: COLORS[t.role] ?? 'bg-navy-600',
    linkedStudentIds: linked?.studentIds.length ? linked.studentIds : undefined,
  };
}

/* ----------------------------------------------------------------------------------------
 * First-run setup: creating a school's first platform administrator needs the setup code
 * Innovexa gives the person installing the school (VITE_SETUP_CODE_HASH = "salt:hash").
 * Without it the setup screen cannot be used, so a stranger cannot claim a new deployment.
 * -------------------------------------------------------------------------------------- */
const SETUP = (() => {
  const raw = import.meta.env.VITE_SETUP_CODE_HASH as string | undefined;
  const [salt, hash] = raw?.split(':') ?? [];
  return salt && hash ? { salt, hash } : null;
})();

const findAccount = (email: string) => getSchool().accounts.find((a) => a.email === email.trim().toLowerCase());

export const authService: AuthService = {
  async signIn(email, password) {
    const t = testAccount(email);
    if (t) return (await hashPassword(password, t.salt)) === t.hash ? { user: testUser(t) } : { user: null, error: WRONG };
    const acct = findAccount(email);
    if (acct?.status === 'invited') return { user: null, error: 'This account has not been activated yet. Choose “First time here? Activate your account”.' };
    if (acct?.status === 'disabled') return { user: null, error: 'This account is disabled. Please contact the school office.' };
    if (acct?.passwordHash && acct.salt && (await hashPassword(password, acct.salt)) === acct.passwordHash) return { user: userFromAccount(acct) };
    return { user: null, error: WRONG };
  },
  async activate(email, code, password) {
    const acct = findAccount(email);
    if (!acct || acct.status !== 'invited' || acct.activationCode !== code.trim()) {
      return { user: null, error: 'We could not match that email and activation code. Check the code given by the school.' };
    }
    const problem = passwordProblem(password);
    if (problem) return { user: null, error: problem };
    const salt = newSalt();
    actions.activateAccount(acct.id, await hashPassword(password, salt), salt);
    return { user: userFromAccount({ ...acct, status: 'active' }) };
  },
  needsSetup() {
    return !getSchool().accounts.some((a) => a.role === 'super_admin');
  },
  setupAvailable() {
    return SETUP != null;
  },
  async setupPlatformAdmin(setupCode, name, email, password) {
    if (!this.needsSetup()) return { user: null, error: 'Setup has already been completed.' };
    if (!SETUP || (await hashPassword(setupCode.trim(), SETUP.salt)) !== SETUP.hash) return { user: null, error: 'That setup code is not valid. Ask Innovexa for the code for this deployment.' };
    if (testAccount(email)) return { user: null, error: 'Use a real email address for the platform administrator.' };
    const problem = passwordProblem(password);
    if (problem) return { user: null, error: problem };
    const acct = actions.createAccount({ email, name, role: 'super_admin', studentIds: [], createdBy: 'First-run setup' });
    const salt = newSalt();
    actions.activateAccount(acct.id, await hashPassword(password, salt), salt);
    return { user: userFromAccount({ ...acct, status: 'active' }) };
  },
  getBySession(session) {
    if (session.startsWith('acct:')) {
      const a = getSchool().accounts.find((x) => x.id === session.slice(5) && x.status === 'active');
      return a ? userFromAccount(a) : undefined;
    }
    if (session.startsWith('test:')) {
      const t = testAccount(session.slice(5));
      return t ? testUser(t) : undefined;
    }
    return undefined;
  },
  async changePassword(user, current, next) {
    const problem = passwordProblem(next);
    if (problem) return { ok: false, error: problem };
    if (current === next) return { ok: false, error: 'Choose a password different from your current one.' };
    if (testAccount(user.email)) return { ok: false, error: 'Test account passwords are managed by the developers.' };
    const acct = findAccount(user.email);
    if (acct?.passwordHash && acct.salt) {
      if ((await hashPassword(current, acct.salt)) !== acct.passwordHash) return { ok: false, error: 'Your current password is incorrect.' };
      const salt = newSalt();
      actions.setAccountPassword(acct.id, await hashPassword(next, salt), salt);
      return { ok: true };
    }
    return { ok: false, error: 'This account cannot change its password here.' };
  },
  sessionFor(user) {
    if (testAccount(user.email)) return `test:${user.email.toLowerCase()}`;
    const a = getSchool().accounts.find((x) => x.email === user.email);
    return a ? `acct:${a.id}` : '';
  },
};
