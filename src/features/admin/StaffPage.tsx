import { useMemo, useState } from 'react';
import { UserPlus } from 'lucide-react';
import { Card, Dialog, Field, Header, Pill, SearchBox, Table } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { CodeReveal, type IssuedCode } from '@/components/live/CodeReveal';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { cleanForm, fullName } from '@/lib/format';
import { validateStaff } from './validation';
import { createStaff, inviteAccount, listStaff, type StaffInput, type StaffRecord } from '@/services/live/people';

const EMPTY: StaffInput = {
  staff_no: '', first_name: '', last_name: '', other_names: null, gender: null, email: null, phone: null,
  position: null, staff_category: 'teaching', employment_status: 'active', hired_on: null,
};
const STATUS_TONE = { active: 'success', on_leave: 'warning', suspended: 'error', left: 'muted' } as const;

function NewStaffDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState<StaffInput>(EMPTY);
  const [invalid, setInvalid] = useState<string | null>(null);
  const create = useMutation(createStaff, { onSuccess: () => { onDone(); onClose(); setF(EMPTY); } });
  const set = (k: keyof StaffInput) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const submit = () => {
    const problem = validateStaff(f);
    setInvalid(problem);
    if (!problem) void create.run(cleanForm(f));
  };
  return (
    <Dialog open={open} onClose={onClose} title="New staff record" wide footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={create.busy} onClick={submit}>{create.busy ? 'Saving…' : 'Create record'}</button>
    </>}>
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Staff number *"><input className="input" value={f.staff_no} onChange={set('staff_no')} /></Field>
        <Field label="Position"><input className="input" value={f.position ?? ''} onChange={set('position')} placeholder="e.g. Mathematics teacher" /></Field>
        <Field label="First name *"><input className="input" value={f.first_name} onChange={set('first_name')} /></Field>
        <Field label="Last name *"><input className="input" value={f.last_name} onChange={set('last_name')} /></Field>
        <Field label="Email" hint="Needed to give this person a sign-in"><input type="email" className="input" value={f.email ?? ''} onChange={set('email')} /></Field>
        <Field label="Phone"><input className="input" value={f.phone ?? ''} onChange={set('phone')} /></Field>
        <Field label="Category">
          <select className="input" value={f.staff_category} onChange={set('staff_category')}>
            <option value="teaching">Teaching</option><option value="administration">Administration</option><option value="support">Support</option>
          </select>
        </Field>
        <Field label="Start date"><input type="date" className="input" value={f.hired_on ?? ''} onChange={set('hired_on')} /></Field>
      </div>
      <div className="mt-4"><FormFeedback error={invalid ? { code: 'invalid', message: invalid } : create.error} /></div>
    </Dialog>
  );
}

export function StaffPage() {
  const { can } = useAuth();
  const staff = useQuery(listStaff, []);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [issued, setIssued] = useState<IssuedCode | null>(null);
  const invite = useMutation(async (s: StaffRecord) => {
    const r = await inviteAccount('staff', s.id, s.email ?? undefined);
    setIssued({ who: fullName(s), identifier: s.email ?? '', code: r.activation.code, expiresAt: r.activation.expires_at, purpose: 'activation' });
  }, { onSuccess: staff.reload });

  const canManage = can('staff.manage');
  const canInvite = can('users.manage');
  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff.status === 'success'
      ? staff.data.filter((s) => !q || `${s.first_name} ${s.last_name} ${s.staff_no} ${s.position ?? ''}`.toLowerCase().includes(q))
      : [];
  }, [staff, search]);

  return (
    <div className="space-y-6">
      <Header title="Staff records" subtitle="Staff exist here before they have a sign-in. Accounts are created by invitation."
        action={canManage && <button type="button" className="btn-primary" onClick={() => setCreating(true)}><UserPlus className="w-4 h-4" /> New staff record</button>} />
      <Card>
        <div className="mb-4 max-w-sm"><SearchBox value={search} onChange={setSearch} placeholder="Search name, number or position" /></div>
        <FormFeedback error={invite.error} />
        <AsyncState query={staff}>
          {() => (
            <Table head={['Name', 'Staff no.', 'Position', 'Status', 'Sign-in']} empty={search ? 'No staff match your search.' : 'No staff records yet.'}>
              {filtered.map((s) => (
                <tr key={s.id}>
                  <td className="font-medium text-navy-900">{fullName(s)}</td>
                  <td>{s.staff_no}</td>
                  <td>{s.position ?? '—'}</td>
                  <td><Pill tone={STATUS_TONE[s.employment_status]}>{s.employment_status.replace('_', ' ')}</Pill></td>
                  <td>
                    {s.profile_id ? <Pill tone="success">Has account</Pill>
                      : canInvite && s.email ? <button type="button" className="btn-secondary text-xs py-1" disabled={invite.busy} onClick={() => void invite.run(s)}>Create sign-in</button>
                      : <span className="text-xs text-navy-400">{s.email ? 'No account' : 'Add an email to invite'}</span>}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </AsyncState>
      </Card>
      <NewStaffDialog open={creating} onClose={() => setCreating(false)} onDone={staff.reload} />
      <CodeReveal issued={issued} onClose={() => setIssued(null)} />
    </div>
  );
}
