/**
 * The signed-in user's access, as computed by the database
 * (`get_my_access`). The frontend uses it to choose a workspace and to hide
 * actions the user cannot perform. It is UX only: every read and write is
 * authorized again by Row Level Security and the workflow functions.
 */
import type { Role } from '../../types';

/** 'unassigned': a login not issued by the school; it is never active and has no access. */
export type AccountType = 'staff' | 'student' | 'guardian' | 'unassigned';

export interface Access {
  profile: { id: string; displayName: string; accountType: AccountType; status: 'invited' | 'active' | 'disabled' };
  roles: { key: string; name: string; expiresAt: string | null }[];
  permissions: string[];
  staffId: string | null;
  studentId: string | null;
  guardianId: string | null;
  linkedStudentIds: string[];
  activeAcademicYearId: string | null;
  enabledModules: string[];
}

/** Workspaces in the order a multi-role user lands in by default. */
const WORKSPACE_PRIORITY: Role[] = [
  'school_admin', 'principal', 'vice_principal', 'academic_officer', 'registrar', 'dean',
  'counselor', 'finance', 'librarian', 'teacher', 'student', 'parent',
];

/** Database role keys that open a workspace. School-defined custom roles grant permissions only. */
export function workspacesFor(access: Access): Role[] {
  const keys = new Set(access.roles.map((r) => r.key));
  return WORKSPACE_PRIORITY.filter((role) => keys.has(role));
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** Validates the RPC payload; throws if it is not the expected shape. */
export function parseAccess(raw: unknown): Access {
  if (!raw || typeof raw !== 'object') throw new Error('Invalid access payload');
  const r = raw as Record<string, unknown>;
  const p = r.profile as Record<string, unknown> | undefined;
  const type = p?.account_type;
  const status = p?.status;
  if (!p || !str(p.id) || (type !== 'staff' && type !== 'student' && type !== 'guardian' && type !== 'unassigned')
      || (status !== 'invited' && status !== 'active' && status !== 'disabled')) {
    throw new Error('Invalid access payload');
  }
  return {
    profile: { id: p.id as string, displayName: str(p.display_name) ?? 'User', accountType: type, status },
    roles: (Array.isArray(r.roles) ? r.roles : [])
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && typeof (x as Record<string, unknown>).key === 'string')
      .map((x) => ({ key: x.key as string, name: str(x.name) ?? (x.key as string), expiresAt: str(x.expires_at) })),
    permissions: strList(r.permissions),
    staffId: str(r.staff_id),
    studentId: str(r.student_id),
    guardianId: str(r.guardian_id),
    linkedStudentIds: strList(r.linked_student_ids),
    activeAcademicYearId: str(r.active_academic_year_id),
    enabledModules: strList(r.enabled_modules),
  };
}

export function hasPermission(access: Access | null | undefined, key: string): boolean {
  return !!access && access.profile.status === 'active' && access.permissions.includes(key);
}
