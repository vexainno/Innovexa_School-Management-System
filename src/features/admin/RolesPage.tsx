import { useMemo, useState } from 'react';
import { Card, Header, Notice, Pill } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { humanize } from '@/lib/format';
import { listPermissions, listRoles, setRolePermission } from '@/services/live/access';

export function RolesPage() {
  const { can } = useAuth();
  const canEdit = can('roles.manage');
  const data = useQuery(async () => {
    const [roles, permissions] = await Promise.all([listRoles(), listPermissions()]);
    return { roles, permissions };
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const toggle = useMutation(setRolePermission, { onSuccess: data.reload });

  const role = useMemo(() => {
    if (data.status !== 'success') return null;
    return data.data.roles.find((r) => r.id === selected) ?? data.data.roles[0] ?? null;
  }, [data, selected]);

  return (
    <div className="space-y-6">
      <Header title="Roles and permissions" subtitle="What each role may do. The database enforces these permissions on every request." />
      {!canEdit && <Notice>You can view roles. Changing permissions requires the “roles” administration permission.</Notice>}
      <AsyncState query={data}>
        {({ roles, permissions }) => {
          const byCategory = permissions.reduce<Record<string, typeof permissions>>((acc, p) => { (acc[p.category] ??= []).push(p); return acc; }, {});
          return (
            <div className="grid lg:grid-cols-[18rem,1fr] gap-6">
              <Card title="Roles">
                <ul className="space-y-1" role="listbox" aria-label="Roles">
                  {roles.map((r) => (
                    <li key={r.id}>
                      <button type="button" role="option" aria-selected={role?.id === r.id} onClick={() => setSelected(r.id)}
                        className={`w-full text-left px-3 py-2 rounded-lg text-sm ${role?.id === r.id ? 'bg-navy-100 text-navy-900 font-medium' : 'text-navy-700 hover:bg-navy-50'}`}>
                        {r.name} <span className="text-xs text-navy-400">· {r.account_type}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>
              {role && (
                <Card title={<span className="flex items-center gap-2">{role.name} {role.is_system && <Pill tone="muted">Built-in</Pill>}</span>}
                  subtitle={`${role.permissionIds.length} permission${role.permissionIds.length === 1 ? '' : 's'}. Changes apply immediately to everyone with this role.`}>
                  <FormFeedback error={toggle.error} />
                  <div className="space-y-5 mt-2">
                    {Object.entries(byCategory).map(([category, perms]) => (
                      <fieldset key={category} disabled={!canEdit || toggle.busy}>
                        <legend className="text-xs font-semibold uppercase tracking-wider text-navy-400 mb-2">{humanize(category)}</legend>
                        <div className="space-y-2">
                          {perms.map((p) => (
                            <label key={p.id} className="flex items-start gap-3 text-sm">
                              <input type="checkbox" className="mt-0.5" checked={role.permissionIds.includes(p.id)}
                                onChange={(e) => void toggle.run(role.id, p.id, e.target.checked)} />
                              <span>
                                <span className="text-navy-900">{p.description}</span>
                                <span className="block text-xs text-navy-400">{p.key}{!p.delegable && ' · cannot be delegated'}</span>
                              </span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    ))}
                  </div>
                </Card>
              )}
            </div>
          );
        }}
      </AsyncState>
    </div>
  );
}
