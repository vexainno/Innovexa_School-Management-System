import { useMemo, useState } from 'react';
import { KeyRound, ShieldPlus, UserX, UserCheck, X } from 'lucide-react';
import { Card, Dialog, Field, Header, Pill, SearchBox, Table, Tabs } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { CodeReveal, type IssuedCode } from '@/components/live/CodeReveal';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { fmtDate } from '@/lib/format';
import {
  assignRole, issueAccessCode, listAccounts, listRoles, revokeRole, setAccountStatus,
  type AccountRow, type RoleRow,
} from '@/services/live/access';

type Filter = 'all' | 'staff' | 'student' | 'guardian' | 'unassigned' | 'disabled';
const STATUS_TONE = { active: 'success', invited: 'warning', disabled: 'error' } as const;

function RoleDialog({ account, roles, onClose, onDone }: { account: AccountRow | null; roles: RoleRow[]; onClose: () => void; onDone: () => void }) {
  const [roleKey, setRoleKey] = useState('');
  const [until, setUntil] = useState('');
  const grant = useMutation(assignRole, { onSuccess: () => { onDone(); onClose(); setRoleKey(''); setUntil(''); } });
  if (!account) return null;
  const held = new Set(account.grants.map((g) => g.roleKey));
  const options = roles.filter((r) => r.account_type === account.account_type && !held.has(r.key));
  return (
    <Dialog open onClose={onClose} title={`Give ${account.display_name} a role`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={!roleKey || grant.busy}
        onClick={() => void grant.run(account.id, roleKey, until ? new Date(`${until}T23:59:59`).toISOString() : null)}>{grant.busy ? 'Saving…' : 'Give role'}</button>
    </>}>
      <div className="space-y-4">
        {options.length === 0 ? <p className="text-sm text-navy-600">There are no further roles for this type of account.</p> : (
          <Field label="Role">
            <select className="input" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
              <option value="">Choose a role</option>
              {options.map((r) => <option key={r.id} value={r.key}>{r.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="Until (optional)" hint="Leave empty for a permanent role."><input type="date" className="input" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
        <p className="text-xs text-navy-500">You can only give roles whose permissions you hold yourself, and you cannot change your own roles.</p>
        <FormFeedback error={grant.error} />
      </div>
    </Dialog>
  );
}

function DisableDialog({ account, onClose, onDone }: { account: AccountRow | null; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState('');
  const disable = useMutation(setAccountStatus, { onSuccess: () => { onDone(); onClose(); setReason(''); } });
  if (!account) return null;
  return (
    <Dialog open onClose={onClose} title={`Disable ${account.display_name}?`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-danger" disabled={!reason.trim() || disable.busy} onClick={() => void disable.run(account.id, 'disabled', reason.trim())}>{disable.busy ? 'Disabling…' : 'Disable account'}</button>
    </>}>
      <div className="space-y-4">
        <p className="text-sm text-navy-700">They are signed out everywhere and lose access to all school data immediately. Their records are kept.</p>
        <Field label="Reason (recorded in the audit log)"><textarea className="input" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <FormFeedback error={disable.error} />
      </div>
    </Dialog>
  );
}

export function AccountsPage() {
  const { access, can } = useAuth();
  const data = useQuery(async () => {
    const [accounts, roles] = await Promise.all([listAccounts(), listRoles()]);
    return { accounts, roles };
  }, []);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [roleFor, setRoleFor] = useState<AccountRow | null>(null);
  const [disableFor, setDisableFor] = useState<AccountRow | null>(null);
  const [issued, setIssued] = useState<IssuedCode | null>(null);

  const revoke = useMutation(revokeRole, { onSuccess: data.reload });
  const enable = useMutation((id: string) => setAccountStatus(id, 'active'), { onSuccess: data.reload });
  const code = useMutation(async (a: AccountRow) => {
    const r = await issueAccessCode(a.id, a.status === 'invited' ? 'activation' : 'recovery');
    setIssued({
      who: a.display_name,
      identifier: a.account_type === 'student' ? 'their student number' : 'their email address',
      code: r.code, expiresAt: r.expires_at, purpose: a.status === 'invited' ? 'activation' : 'recovery',
    });
  }, { onSuccess: data.reload });

  const canManage = can('users.manage');
  const rows = useMemo(() => {
    if (data.status !== 'success') return [];
    const q = search.trim().toLowerCase();
    return data.data.accounts.filter((a) =>
      (filter === 'all' || (filter === 'disabled' ? a.status === 'disabled' : a.account_type === filter))
      && (!q || a.display_name.toLowerCase().includes(q)));
  }, [data, filter, search]);
  const counts = (f: Filter) => data.status === 'success'
    ? data.data.accounts.filter((a) => f === 'all' || (f === 'disabled' ? a.status === 'disabled' : a.account_type === f)).length : undefined;

  return (
    <div className="space-y-6">
      <Header title="User accounts" subtitle="Everyone who can sign in. Accounts are created from staff, student and guardian records." />
      <Card>
        <Tabs<Filter> value={filter} onChange={setFilter} tabs={(['all', 'staff', 'student', 'guardian', 'unassigned', 'disabled'] as Filter[]).map((f) => ({
          id: f, label: ({ all: 'All', staff: 'Staff', student: 'Students', guardian: 'Guardians', unassigned: 'Not issued by school', disabled: 'Disabled' } as const)[f], count: counts(f),
        }))} />
        <div className="mb-4 max-w-sm"><SearchBox value={search} onChange={setSearch} placeholder="Search by name" /></div>
        <FormFeedback error={revoke.error ?? enable.error ?? code.error} />
        <AsyncState query={data}>
          {() => (
            <Table head={['Name', 'Type', 'Status', 'Roles', 'Since', '']} empty="No accounts match.">
              {rows.map((a) => {
                const self = a.id === access?.profile.id;
                return (
                  <tr key={a.id}>
                    <td className="font-medium text-navy-900">{a.display_name}{self && <span className="text-xs text-navy-400"> (you)</span>}</td>
                    <td className="capitalize">{a.account_type === 'unassigned'
                      ? <span title="Created outside the school's invitation process. It has no access and cannot be activated; disable it."><Pill tone="error">Not issued by school</Pill></span>
                      : a.account_type}</td>
                    <td><Pill tone={STATUS_TONE[a.status]}>{a.status}</Pill>{a.disabled_reason && <span className="block text-xs text-navy-400 mt-1">{a.disabled_reason}</span>}</td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {a.grants.length === 0 && <span className="text-xs text-navy-400">None</span>}
                        {a.grants.map((g) => (
                          <span key={g.id} className="inline-flex items-center gap-1 rounded-full bg-navy-100 text-navy-700 text-xs px-2 py-0.5">
                            {g.roleName}{g.expiresAt && <span className="text-navy-400"> until {fmtDate(g.expiresAt)}</span>}
                            {canManage && !self && (
                              <button type="button" aria-label={`Remove ${g.roleName}`} className="hover:text-error-600" disabled={revoke.busy}
                                onClick={() => window.confirm(`Remove the ${g.roleName} role from ${a.display_name}?`) && void revoke.run(g.id)}><X className="w-3 h-3" /></button>
                            )}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">{fmtDate(a.created_at)}</td>
                    <td>
                      {canManage && !self && (
                        <div className="flex flex-wrap justify-end gap-1">
                          {a.status !== 'disabled' && <button type="button" className="btn-ghost text-xs" onClick={() => setRoleFor(a)}><ShieldPlus className="w-3.5 h-3.5" /> Role</button>}
                          {a.status !== 'disabled' && (
                            <button type="button" className="btn-ghost text-xs" disabled={code.busy}
                              onClick={() => window.confirm(`Issue a new ${a.status === 'invited' ? 'activation' : 'recovery'} code for ${a.display_name}? Any earlier code stops working.`) && void code.run(a)}>
                              <KeyRound className="w-3.5 h-3.5" /> {a.status === 'invited' ? 'New code' : 'Reset access'}
                            </button>
                          )}
                          {a.status === 'disabled'
                            ? <button type="button" className="btn-ghost text-xs" disabled={enable.busy} onClick={() => void enable.run(a.id)}><UserCheck className="w-3.5 h-3.5" /> Enable</button>
                            : <button type="button" className="btn-ghost text-xs text-error-600" onClick={() => setDisableFor(a)}><UserX className="w-3.5 h-3.5" /> Disable</button>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </Table>
          )}
        </AsyncState>
      </Card>
      {data.status === 'success' && <RoleDialog account={roleFor} roles={data.data.roles} onClose={() => setRoleFor(null)} onDone={data.reload} />}
      <DisableDialog account={disableFor} onClose={() => setDisableFor(null)} onDone={data.reload} />
      <CodeReveal issued={issued} onClose={() => setIssued(null)} />
    </div>
  );
}
