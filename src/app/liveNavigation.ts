/**
 * Live-mode navigation: which connected screens a user sees.
 *
 * In live mode only screens backed by the school database are offered.
 * Visibility follows the user's effective permissions (from the database),
 * so a principal who holds `audit.view` sees the audit log without a
 * separate admin workspace. This is UX only; the database enforces access.
 */
import type { NavItem, Role } from '../types';
import type { Access } from '../features/auth/access';

export type LivePageKey =
  | 'dashboard' | 'school-settings' | 'academic-years' | 'staff' | 'students' | 'accounts' | 'roles' | 'audit' | 'retention' | 'account';

interface LivePageRule {
  key: LivePageKey;
  icon: string;
  group?: string;
  label: (role: Role, access: Access) => string;
  allowed: (role: Role, access: Access) => boolean;
}

const has = (a: Access, ...keys: string[]) => keys.some((k) => a.permissions.includes(k));

const RULES: LivePageRule[] = [
  { key: 'dashboard', icon: 'LayoutDashboard', label: (r) => (r === 'school_admin' ? 'Administration Overview' : 'Home'), allowed: () => true },
  {
    key: 'students', icon: 'Users', group: 'People',
    label: (_r, a) => (has(a, 'student.view_all') ? 'Student Directory'
      : a.profile.accountType === 'guardian' ? 'My Children'
      : a.profile.accountType === 'student' ? 'My Record' : 'My Students'),
    allowed: (r, a) => has(a, 'student.view_all', 'student.register') || r === 'teacher' || r === 'parent' || r === 'student',
  },
  { key: 'staff', icon: 'UserCog', group: 'People', label: () => 'Staff Records', allowed: (_r, a) => has(a, 'staff.manage', 'staff.view') },
  { key: 'school-settings', icon: 'Building2', group: 'School', label: () => 'School Profile and Settings', allowed: (_r, a) => has(a, 'school.configure') },
  { key: 'academic-years', icon: 'CalendarRange', group: 'School', label: () => 'Academic Years and Terms', allowed: (_r, a) => has(a, 'academic_year.manage') },
  { key: 'accounts', icon: 'KeyRound', group: 'Access', label: () => 'User Accounts', allowed: (_r, a) => has(a, 'users.manage') },
  { key: 'roles', icon: 'Shield', group: 'Access', label: () => 'Roles and Permissions', allowed: (_r, a) => has(a, 'roles.manage', 'users.manage') },
  { key: 'audit', icon: 'ScrollText', group: 'Access', label: () => 'Audit Log', allowed: (_r, a) => has(a, 'audit.view') },
  { key: 'retention', icon: 'Archive', group: 'Access', label: () => 'Data Retention', allowed: (_r, a) => has(a, 'retention.manage') },
  { key: 'account', icon: 'Settings', group: 'Me', label: () => 'My Account', allowed: () => true },
];

export function liveNav(role: Role, access: Access): NavItem[] {
  return RULES.filter((p) => p.allowed(role, access)).map((p) => ({ page: p.key, label: p.label(role, access), icon: p.icon, group: p.group }));
}

export function isLivePageAllowed(page: string, role: Role, access: Access): page is LivePageKey {
  return RULES.some((p) => p.key === page && p.allowed(role, access));
}
