/** User accounts, roles, permissions and the audit log. */
import { db } from '@/lib/supabase';
import { unwrap } from '@/lib/errors';

export interface AccountRow {
  id: string;
  display_name: string;
  /** 'unassigned': a login not issued by the school (e.g. self-registration); it has no access. */
  account_type: 'staff' | 'student' | 'guardian' | 'unassigned';
  status: 'invited' | 'active' | 'disabled';
  disabled_reason: string | null;
  created_at: string;
  grants: { id: string; roleKey: string; roleName: string; expiresAt: string | null }[];
}

interface AccountQueryRow extends Omit<AccountRow, 'grants'> {
  user_roles: { id: string; revoked_at: string | null; expires_at: string | null; roles: { key: string; name: string } | null }[];
}

export async function listAccounts(): Promise<AccountRow[]> {
  const rows = unwrap(await db().from('profiles')
    .select('id, display_name, account_type, status, disabled_reason, created_at, user_roles!user_roles_profile_id_fkey(id, revoked_at, expires_at, roles(key, name))')
    .neq('status', 'deleted') // tombstones of deleted logins are not accounts
    .order('display_name')) as unknown as AccountQueryRow[];
  return rows.map(({ user_roles, ...p }) => ({
    ...p,
    grants: (user_roles ?? [])
      .filter((g) => !g.revoked_at && (!g.expires_at || new Date(g.expires_at) > new Date()))
      .map((g) => ({ id: g.id, roleKey: g.roles?.key ?? '', roleName: g.roles?.name ?? '', expiresAt: g.expires_at })),
  }));
}

export async function setAccountStatus(profileId: string, status: 'active' | 'disabled', reason?: string): Promise<void> {
  unwrap(await db().rpc('set_account_status', { p_profile_id: profileId, p_status: status, p_reason: reason ?? null }));
}

export async function issueAccessCode(profileId: string, purpose: 'activation' | 'recovery'): Promise<{ code: string; expires_at: string }> {
  return unwrap(await db().rpc('issue_activation_code', { p_profile_id: profileId, p_purpose: purpose }));
}

export async function assignRole(profileId: string, roleKey: string, expiresAt?: string | null): Promise<void> {
  unwrap(await db().rpc('assign_role', { p_profile_id: profileId, p_role_key: roleKey, p_expires_at: expiresAt ?? null }));
}

export async function revokeRole(userRoleId: string): Promise<void> {
  unwrap(await db().rpc('revoke_role', { p_user_role_id: userRoleId }));
}

export interface RoleRow {
  id: string; key: string; name: string; description: string | null;
  account_type: 'staff' | 'student' | 'guardian'; is_system: boolean; permissionIds: string[];
}
export interface PermissionRow { id: string; key: string; category: string; description: string; delegable: boolean }

export async function listRoles(): Promise<RoleRow[]> {
  const rows = unwrap(await db().from('roles')
    .select('id, key, name, description, account_type, is_system, role_permissions(permission_id)')
    .order('account_type').order('name')) as unknown as (Omit<RoleRow, 'permissionIds'> & { role_permissions: { permission_id: string }[] })[];
  return rows.map(({ role_permissions, ...r }) => ({ ...r, permissionIds: (role_permissions ?? []).map((x) => x.permission_id) }));
}

export async function listPermissions(): Promise<PermissionRow[]> {
  return unwrap(await db().from('permissions').select('id, key, category, description, delegable').order('category').order('key'));
}

export async function setRolePermission(roleId: string, permissionId: string, granted: boolean): Promise<void> {
  if (granted) unwrap(await db().from('role_permissions').insert({ role_id: roleId, permission_id: permissionId }));
  else unwrap(await db().from('role_permissions').delete().eq('role_id', roleId).eq('permission_id', permissionId));
}

export interface AuditEntry {
  id: string; occurred_at: string; action: string; entity_table: string | null; entity_id: string | null;
  details: Record<string, unknown>; actor: { display_name: string } | null;
}

export async function listAudit(page: number, pageSize: number, table?: string): Promise<{ rows: AuditEntry[]; total: number }> {
  let q = db().from('audit_log')
    .select('id, occurred_at, action, entity_table, entity_id, details, actor:profiles!audit_log_actor_id_fkey(display_name)', { count: 'exact' })
    .order('occurred_at', { ascending: false })
    .range(page * pageSize, page * pageSize + pageSize - 1);
  if (table) q = q.eq('entity_table', table);
  const { data, error, count } = await q;
  if (error) throw error;
  return { rows: (data ?? []) as unknown as AuditEntry[], total: count ?? 0 };
}

export type CountKey = 'staff' | 'students' | 'accounts' | 'pendingGuardianLinks';

/**
 * School-wide counts. RLS applies to counts too, so callers must request
 * only counts the user is permitted to see in full; otherwise a "0" would
 * mean "not permitted", not "none".
 */
export async function adminCounts(keys: CountKey[]): Promise<Partial<Record<CountKey, number>>> {
  const head = { count: 'exact' as const, head: true };
  const queries = {
    staff: () => db().from('staff').select('id', head).neq('employment_status', 'left'),
    students: () => db().from('students').select('id', head).eq('status', 'active'),
    accounts: () => db().from('profiles').select('id', head).eq('status', 'active'),
    pendingGuardianLinks: () => db().from('guardian_links').select('id', head).eq('status', 'pending'),
  };
  const results = await Promise.all(keys.map((k) => queries[k]()));
  const failed = results.find((r) => r.error);
  if (failed) throw failed.error;
  return Object.fromEntries(keys.map((k, i) => [k, results[i].count ?? 0]));
}
