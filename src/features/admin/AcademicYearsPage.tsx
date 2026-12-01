import { useState } from 'react';
import { CalendarPlus, Plus, Trash2 } from 'lucide-react';
import { Card, Dialog, Field, Header, Pill } from '@/components/kit';
import { AsyncState, FormFeedback } from '@/components/live/AsyncState';
import { useAuth } from '@/context/AuthContext';
import { useMutation, useQuery } from '@/lib/useQuery';
import { fmtDate } from '@/lib/format';
import { validateDateRange, validateTermInYear } from './validation';
import {
  activateAcademicYear, addTerm, createAcademicYear, deleteAcademicYear, deleteTerm, listAcademicYears,
  type AcademicYear, type Term,
} from '@/services/live/school';

const STATUS_TONE = { active: 'success', planned: 'navy', closed: 'muted' } as const;
const KINDS: { value: Term['kind']; label: string }[] = [
  { value: 'term', label: 'Term' }, { value: 'semester', label: 'Semester' },
  { value: 'marking_period', label: 'Marking period' }, { value: 'quarter', label: 'Quarter' },
];

function NewYearDialog({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', starts_on: '', ends_on: '' });
  const [invalid, setInvalid] = useState<string | null>(null);
  const create = useMutation(createAcademicYear, { onSuccess: () => { onDone(); onClose(); setF({ name: '', starts_on: '', ends_on: '' }); } });
  const submit = () => {
    const problem = validateDateRange(f);
    setInvalid(problem);
    if (!problem) void create.run({ name: f.name.trim(), starts_on: f.starts_on, ends_on: f.ends_on });
  };
  return (
    <Dialog open={open} onClose={onClose} title="New academic year" footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={create.busy} onClick={submit}>{create.busy ? 'Creating…' : 'Create year'}</button>
    </>}>
      <div className="space-y-4">
        <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="2026/2027" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Starts"><input type="date" className="input" value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /></Field>
          <Field label="Ends"><input type="date" className="input" value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></Field>
        </div>
        <p className="text-xs text-navy-500">New years start as <b>planned</b>. Add terms, then activate the year when it begins.</p>
        <FormFeedback error={invalid ? { code: 'invalid', message: invalid } : create.error} />
      </div>
    </Dialog>
  );
}

function NewTermDialog({ year, onClose, onDone }: { year: AcademicYear | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ name: '', kind: 'term' as Term['kind'], starts_on: '', ends_on: '' });
  const [invalid, setInvalid] = useState<string | null>(null);
  const create = useMutation(addTerm, { onSuccess: () => { onDone(); onClose(); setF({ name: '', kind: 'term', starts_on: '', ends_on: '' }); } });
  if (!year) return null;
  const submit = () => {
    const problem = validateTermInYear(f, year);
    setInvalid(problem);
    if (!problem) {
      const sequence = Math.max(0, ...year.terms.filter((t) => !t.parent_term_id).map((t) => t.sequence)) + 1;
      void create.run({ academic_year_id: year.id, name: f.name.trim(), kind: f.kind, sequence, starts_on: f.starts_on, ends_on: f.ends_on });
    }
  };
  return (
    <Dialog open onClose={onClose} title={`Add a term to ${year.name}`} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className="btn-primary" disabled={create.busy} onClick={submit}>{create.busy ? 'Adding…' : 'Add term'}</button>
    </>}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="First Semester" /></Field>
          <Field label="Type">
            <select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as Term['kind'] })}>
              {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
          </Field>
          <Field label="Starts"><input type="date" className="input" min={year.starts_on} max={year.ends_on} value={f.starts_on} onChange={(e) => setF({ ...f, starts_on: e.target.value })} /></Field>
          <Field label="Ends"><input type="date" className="input" min={year.starts_on} max={year.ends_on} value={f.ends_on} onChange={(e) => setF({ ...f, ends_on: e.target.value })} /></Field>
        </div>
        <FormFeedback error={invalid ? { code: 'invalid', message: invalid } : create.error} />
      </div>
    </Dialog>
  );
}

export function AcademicYearsPage() {
  const { can } = useAuth();
  const canEdit = can('academic_year.manage');
  const years = useQuery(listAcademicYears, []);
  const [creating, setCreating] = useState(false);
  const [termYear, setTermYear] = useState<AcademicYear | null>(null);
  const activate = useMutation(activateAcademicYear, { successMessage: 'Academic year activated. The previous year is now closed.', onSuccess: years.reload });
  const removeYear = useMutation(deleteAcademicYear, { onSuccess: years.reload });
  const removeTerm = useMutation(deleteTerm, { onSuccess: years.reload });

  const confirmActivate = (y: AcademicYear, current: AcademicYear | undefined) => {
    const msg = current
      ? `Activate ${y.name}? ${current.name} will be closed. Closed years cannot be reopened.`
      : `Activate ${y.name}?`;
    if (window.confirm(msg)) void activate.run(y.id);
  };

  return (
    <div className="space-y-6">
      <Header title="Academic years and terms" subtitle="Classes, enrollments and teaching assignments belong to a year, so earlier years stay accurate."
        action={canEdit && <button type="button" className="btn-primary" onClick={() => setCreating(true)}><CalendarPlus className="w-4 h-4" /> New academic year</button>} />
      <FormFeedback error={activate.error ?? removeYear.error ?? removeTerm.error} success={activate.success} />
      <AsyncState query={years} isEmpty={(rows) => rows.length === 0} empty="No academic years yet. Create the current year to begin.">
        {(rows) => {
          const current = rows.find((y) => y.status === 'active');
          return (
            <div className="space-y-4">
              {rows.map((y) => (
                <Card key={y.id} title={<span className="flex items-center gap-2">{y.name} <Pill tone={STATUS_TONE[y.status]}>{y.status}</Pill></span>}
                  subtitle={`${fmtDate(y.starts_on)} – ${fmtDate(y.ends_on)}`}
                  action={canEdit && y.status !== 'closed' && (
                    <div className="flex flex-wrap gap-2">
                      <button type="button" className="btn-secondary text-sm" onClick={() => setTermYear(y)}><Plus className="w-4 h-4" /> Add term</button>
                      {y.status === 'planned' && <>
                      <button type="button" className="btn-primary text-sm" disabled={activate.busy || y.terms.length === 0}
                        title={y.terms.length === 0 ? 'Add at least one term first' : undefined} onClick={() => confirmActivate(y, current)}>Activate</button>
                      <button type="button" className="btn-ghost text-sm text-error-600" aria-label={`Delete ${y.name}`}
                        onClick={() => window.confirm(`Delete the planned year ${y.name}?`) && void removeYear.run(y.id)}><Trash2 className="w-4 h-4" /></button>
                      </>}
                    </div>
                  )}>
                  {y.terms.length === 0 ? <p className="text-sm text-navy-500">No terms yet.</p> : (
                    <ul className="divide-y divide-navy-50">
                      {y.terms.map((t) => (
                        <li key={t.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                          <span className="text-navy-800">{t.name} <span className="text-navy-400">· {KINDS.find((k) => k.value === t.kind)?.label}</span></span>
                          <span className="flex items-center gap-3 text-navy-500">
                            {fmtDate(t.starts_on)} – {fmtDate(t.ends_on)}
                            {canEdit && y.status === 'planned' && (
                              <button type="button" className="text-error-600 hover:underline" aria-label={`Delete ${t.name}`}
                                onClick={() => window.confirm(`Delete ${t.name}?`) && void removeTerm.run(t.id)}><Trash2 className="w-4 h-4" /></button>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          );
        }}
      </AsyncState>
      <NewYearDialog open={creating} onClose={() => setCreating(false)} onDone={years.reload} />
      <NewTermDialog year={termYear} onClose={() => setTermYear(null)} onDone={years.reload} />
    </div>
  );
}
