/**
 * Guidance Counselor workspace and the student's counseling appointments, on the live school record.
 * Cases arrive from the Dean (incident referred to the counselor), from early-warning referrals,
 * from students asking for help, or are opened by the counselor. Notes stay counselor-only;
 * leadership sees category and intensity only.
 */
import { useMemo, useState } from 'react';
import { AlertTriangle, CalendarCheck, CalendarPlus, CheckCircle2, ClipboardList, HeartHandshake, Plus, Users } from 'lucide-react';
import type { CounselingAppointment, CounselingSummary, SchoolState } from '@/store/types';
import { actions, activeStudents, className, fmtDate, studentById, studentIdForUser, useSchool } from '@/store/store';
import { Card, Dialog, Field, Header, Notice, Pill, SearchBox, Stat, Table, Tabs } from '@/components/kit';
import { greeting, useMe, type PageProps } from './shared';

const today = () => new Date().toISOString().slice(0, 10);
/** "Tue 1 Dec 2026, 13:30" — never a raw timestamp. */
const when = (iso: string) => {
  const d = new Date(iso.length <= 10 ? `${iso}T12:00:00` : iso);
  const date = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  return iso.length <= 10 ? date : `${date}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
};
const time12 = (t: string) => { const [h, m] = t.split(':').map(Number); return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

const SOURCE_LABEL: Record<NonNullable<CounselingSummary['source']>, string> = {
  dean: 'Referred by the Dean', early_warning: 'Early-warning referral', teacher: 'Referred by a teacher', student: 'Student asked for help', parent: 'Parent request', counselor: 'Opened by the counselor',
};
const STATUS_TONE = { open: 'warning', monitoring: 'navy', closed: 'muted' } as const;
const INTENSITY_TONE = { high: 'error', medium: 'warning', low: 'success' } as const;
const INTERVENTION_KINDS = ['Individual session', 'Group session', 'Guardian call', 'Guardian meeting', 'Teacher consultation', 'Restorative meeting', 'Career session', 'Referral to outside service'];

function openFollowUps(s: SchoolState) {
  return s.counseling.filter((c) => c.status !== 'closed').flatMap((c) => (c.followUps ?? []).filter((f) => !f.done).map((f) => ({ c, f }))).sort((a, b) => a.f.due.localeCompare(b.f.due));
}

/* ================================ Dashboard ================================ */

export function CounselorDashboard({ onNavigate }: PageProps) {
  const s = useSchool();
  const me = useMe();
  const open = s.counseling.filter((c) => c.status === 'open');
  const monitoring = s.counseling.filter((c) => c.status === 'monitoring');
  const fus = openFollowUps(s);
  const overdue = fus.filter((x) => x.f.due < today());
  const requests = (s.appointments ?? []).filter((a) => a.status === 'requested');
  const upcoming = (s.appointments ?? []).filter((a) => a.status === 'confirmed' && a.date >= today()).sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const newFromDean = s.counseling.filter((c) => c.source === 'dean' && c.status === 'open' && !(c.interventions ?? []).length);
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title={greeting(me.name)} subtitle="Guidance and Counseling" />
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Open cases" value={open.length} sub={`${open.filter((c) => c.intensity === 'high').length} high intensity`} tone={open.length ? 'warning' : 'success'} icon={<HeartHandshake className="w-5 h-5" />} onClick={() => onNavigate('cases')} />
        <Stat label="Monitoring" value={monitoring.length} icon={<Users className="w-5 h-5" />} onClick={() => onNavigate('cases')} />
        <Stat label="Follow-ups due" value={fus.length} sub={overdue.length ? `${overdue.length} overdue` : 'none overdue'} tone={overdue.length ? 'error' : 'navy'} icon={<ClipboardList className="w-5 h-5" />} onClick={() => onNavigate('follow-ups')} />
        <Stat label="Appointment requests" value={requests.length} sub={`${upcoming.length} confirmed coming up`} tone={requests.length ? 'warning' : 'navy'} icon={<CalendarCheck className="w-5 h-5" />} onClick={() => onNavigate('availability')} />
      </div>
      {newFromDean.length > 0 && <Notice tone="warning">{newFromDean.length} student{newFromDean.length === 1 ? ' was' : 's were'} referred by the Dean and {newFromDean.length === 1 ? 'has' : 'have'} not been seen yet: {newFromDean.map((c) => studentById(s, c.studentId)?.name).join(', ')}.</Notice>}
      <div className="grid xl:grid-cols-2 gap-6">
        <Card title="Open and monitored cases" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('cases')}>All cases</button>}>
          <Table head={['Student', 'Concern', 'Intensity', 'Came from']} empty="No open cases.">
            {[...open, ...monitoring].slice(0, 8).map((c) => { const st = studentById(s, c.studentId); return <tr key={c.id}><td className="font-medium">{st?.name}<span className="block text-xs text-navy-500">{st ? className(st.grade, st.section) : ''}</span></td><td>{c.category}</td><td><Pill tone={INTENSITY_TONE[c.intensity]}>{c.intensity}</Pill></td><td className="text-xs text-navy-600">{c.source ? SOURCE_LABEL[c.source] : '—'}</td></tr>; })}
          </Table>
        </Card>
        <Card title="Next follow-ups" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('follow-ups')}>All follow-ups</button>}>
          {fus.length ? <ul className="divide-y divide-navy-100">{fus.slice(0, 6).map(({ c, f }) => <li key={f.id} className="py-2.5 text-sm flex justify-between gap-3"><span><span className="font-medium text-navy-900">{f.task}</span><span className="block text-xs text-navy-500">{studentById(s, c.studentId)?.name}</span></span><span className={`text-xs whitespace-nowrap ${f.due < today() ? 'text-error-600 font-medium' : 'text-navy-500'}`}>{f.due < today() ? 'Overdue · ' : ''}{when(f.due)}</span></li>)}</ul> : <p className="text-sm text-navy-500">Nothing due.</p>}
        </Card>
        <Card title="Appointments" className="xl:col-span-2" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('availability')}>Manage</button>}>
          <Table head={['Student', 'When', 'Status']} empty="No requests or confirmed appointments.">
            {[...requests, ...upcoming].slice(0, 8).map((a) => <tr key={a.id}><td className="font-medium">{studentById(s, a.studentId)?.name}</td><td>{when(a.date)}, {time12(a.start)}</td><td><Pill tone={a.status === 'requested' ? 'warning' : 'success'}>{a.status === 'requested' ? 'Awaiting your reply' : 'Confirmed'}</Pill></td></tr>)}
          </Table>
        </Card>
      </div>
    </div>
  );
}

/* ================================ Cases ================================ */

export function CounselorCases() {
  const s = useSchool();
  const me = useMe();
  const [status, setStatus] = useState<'active' | 'closed' | 'all'>('active');
  const [q, setQ] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = s.counseling
    .filter((c) => (status === 'all' ? true : status === 'closed' ? c.status === 'closed' : c.status !== 'closed'))
    .filter((c) => !q || `${studentById(s, c.studentId)?.name ?? ''} ${c.category}`.toLowerCase().includes(q.toLowerCase()));
  const sel = s.counseling.find((c) => c.id === openId) ?? null;
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Support Cases" subtitle="Notes are visible to counselors only. Leadership sees the concern and intensity, never the notes." action={<button type="button" className="btn-primary" onClick={() => setCreating(true)}><Plus className="w-4 h-4" /> Open a case</button>} />
      <Card action={<div className="flex gap-2"><select className="input py-1.5 text-sm" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Status"><option value="active">Open and monitoring</option><option value="closed">Closed</option><option value="all">All</option></select><SearchBox value={q} onChange={setQ} placeholder="Search student or concern" /></div>}>
        <Table head={['Student', 'Concern', 'Intensity', 'Status', 'Came from', 'Opened', '']} empty="No cases.">
          {list.map((c) => { const st = studentById(s, c.studentId); return (
            <tr key={c.id}>
              <td className="font-medium">{st?.name}<span className="block text-xs text-navy-500">{st ? `${className(st.grade, st.section)} · ${st.studentNo}` : ''}</span></td>
              <td>{c.category}</td><td><Pill tone={INTENSITY_TONE[c.intensity]}>{c.intensity}</Pill></td><td><Pill tone={STATUS_TONE[c.status]}>{c.status}</Pill></td>
              <td className="text-xs text-navy-600">{c.source ? SOURCE_LABEL[c.source] : '—'}{c.referredBy && <span className="block text-navy-400">{c.referredBy}</span>}</td>
              <td className="text-xs">{when(c.openedAt.slice(0, 10))}</td>
              <td><button type="button" className="btn-secondary text-xs" onClick={() => setOpenId(c.id)}>Open</button></td>
            </tr>
          ); })}
        </Table>
      </Card>
      <CaseDialog c={sel} onClose={() => setOpenId(null)} me={me.name} />
      <NewCaseDialog open={creating} onClose={(id) => { setCreating(false); if (id) setOpenId(id); }} />
    </div>
  );
}

function CaseDialog({ c, onClose, me }: { c: CounselingSummary | null; onClose: () => void; me: string }) {
  const s = useSchool();
  const [note, setNote] = useState('');
  const [iv, setIv] = useState({ date: today(), kind: INTERVENTION_KINDS[0], summary: '' });
  const [fu, setFu] = useState({ due: '', task: '' });
  const [outcome, setOutcome] = useState('');
  const st = c ? studentById(s, c.studentId) : null;
  const inc = c?.incidentId ? s.incidents.find((i) => i.id === c.incidentId) : null;
  return (
    <Dialog open={!!c} onClose={onClose} wide title={st ? `${st.name} — ${c?.category}` : ''}>
      {c && st && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <Pill tone={STATUS_TONE[c.status]}>{c.status}</Pill><Pill tone={INTENSITY_TONE[c.intensity]}>{c.intensity} intensity</Pill>
            <span className="text-navy-500">{className(st.grade, st.section)} · opened {when(c.openedAt.slice(0, 10))}{c.source ? ` · ${SOURCE_LABEL[c.source]}` : ''}{c.referredBy ? ` (${c.referredBy})` : ''}</span>
          </div>
          {c.reason && <p className="text-sm text-navy-700 bg-navy-50 rounded-lg p-3">{c.reason}</p>}
          {inc && <p className="text-xs text-navy-500">Linked to the Dean's incident: {inc.category}, reported {fmtDate(inc.reportedAt)}. The Dean's investigation notes stay with the Dean.</p>}
          <p className="text-xs text-navy-500">Guardian: {st.guardianName} · {st.guardianPhone}</p>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Status"><select className="input" value={c.status} onChange={(e) => actions.updateCase(c.id, { status: e.target.value as CounselingSummary['status'], outcome: outcome || c.outcome })}><option value="open">Open</option><option value="monitoring">Monitoring</option><option value="closed">Closed</option></select></Field>
            <Field label="Intensity"><select className="input" value={c.intensity} onChange={(e) => actions.updateCase(c.id, { intensity: e.target.value as CounselingSummary['intensity'] })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>
            <Field label="Outcome (when closing)"><input className="input" value={outcome || c.outcome || ''} onChange={(e) => setOutcome(e.target.value)} onBlur={() => outcome && actions.updateCase(c.id, { outcome })} placeholder="e.g. Settled; no further support needed" /></Field>
          </div>
          <div className="grid lg:grid-cols-2 gap-5">
            <div>
              <p className="label">Interventions</p>
              <ul className="space-y-2 text-sm mb-3">{(c.interventions ?? []).map((x) => <li key={x.id} className="border-l-2 border-navy-200 pl-3"><span className="font-medium">{x.kind}</span> · <span className="text-navy-500">{when(x.date)}</span><p className="text-navy-700">{x.summary}</p></li>)}{!(c.interventions ?? []).length && <li className="text-navy-500">None recorded yet.</li>}</ul>
              <div className="grid grid-cols-2 gap-2">
                <input type="date" className="input text-sm" max={today()} value={iv.date} onChange={(e) => setIv({ ...iv, date: e.target.value })} aria-label="Intervention date" />
                <select className="input text-sm" value={iv.kind} onChange={(e) => setIv({ ...iv, kind: e.target.value })} aria-label="Intervention type">{INTERVENTION_KINDS.map((k) => <option key={k}>{k}</option>)}</select>
              </div>
              <textarea className="input text-sm mt-2 min-h-[60px]" value={iv.summary} onChange={(e) => setIv({ ...iv, summary: e.target.value })} placeholder="What happened and what was agreed" aria-label="Intervention summary" />
              <button type="button" className="btn-secondary text-sm mt-2" disabled={!iv.summary.trim()} onClick={() => { actions.addIntervention(c.id, { ...iv, summary: iv.summary.trim() }, me); setIv({ ...iv, summary: '' }); }}>Record intervention</button>
            </div>
            <div>
              <p className="label">Follow-ups</p>
              <ul className="space-y-1.5 text-sm mb-3">{(c.followUps ?? []).map((f) => <li key={f.id} className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={f.done} onChange={(e) => actions.setCaseFollowUpDone(c.id, f.id, e.target.checked)} aria-label={f.task} /><span className={f.done ? 'line-through text-navy-400' : ''}>{f.task}<span className={`block text-xs ${!f.done && f.due < today() ? 'text-error-600' : 'text-navy-500'}`}>{f.done && f.doneAt ? `Done ${when(f.doneAt.slice(0, 10))}` : `Due ${when(f.due)}`}</span></span></li>)}{!(c.followUps ?? []).length && <li className="text-navy-500">None planned.</li>}</ul>
              <div className="grid grid-cols-[140px_1fr] gap-2"><input type="date" className="input text-sm" min={today()} value={fu.due} onChange={(e) => setFu({ ...fu, due: e.target.value })} aria-label="Follow-up due" /><input className="input text-sm" value={fu.task} onChange={(e) => setFu({ ...fu, task: e.target.value })} placeholder="What to do" aria-label="Follow-up task" /></div>
              <button type="button" className="btn-secondary text-sm mt-2" disabled={!fu.due || !fu.task.trim()} onClick={() => { actions.addCaseFollowUp(c.id, fu.due, fu.task.trim()); setFu({ due: '', task: '' }); }}>Add follow-up</button>
            </div>
          </div>
          <div>
            <p className="label">Private notes (counselors only)</p>
            <ul className="space-y-2 text-sm mb-2">{(c.notes ?? []).map((n) => <li key={n.id} className="bg-navy-50 rounded-lg p-3"><p className="text-navy-800">{n.text}</p><p className="text-xs text-navy-500 mt-1">{n.by} · {when(n.at)}</p></li>)}</ul>
            <textarea className="input text-sm min-h-[60px]" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Add a note" aria-label="New note" />
            <button type="button" className="btn-secondary text-sm mt-2" disabled={!note.trim()} onClick={() => { actions.addCaseNote(c.id, note.trim(), me); setNote(''); }}>Save note</button>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function NewCaseDialog({ open, onClose }: { open: boolean; onClose: (id?: string) => void }) {
  const s = useSchool();
  const me = useMe();
  const [q, setQ] = useState('');
  const [form, setForm] = useState({ studentId: '', category: '', intensity: 'low' as CounselingSummary['intensity'], source: 'counselor' as NonNullable<CounselingSummary['source']>, reason: '' });
  const matches = q.length >= 2 ? activeStudents(s).filter((x) => `${x.name} ${x.studentNo}`.toLowerCase().includes(q.toLowerCase())).slice(0, 6) : [];
  const st = studentById(s, form.studentId);
  return (
    <Dialog open={open} onClose={() => onClose()} title="Open a case" footer={<><button type="button" className="btn-secondary" onClick={() => onClose()}>Cancel</button><button type="button" className="btn-primary" disabled={!form.studentId || !form.category.trim()} onClick={() => { const id = actions.openCase({ ...form, category: form.category.trim(), reason: form.reason.trim(), referredBy: form.source === 'counselor' ? me.name : undefined }); setForm({ studentId: '', category: '', intensity: 'low', source: 'counselor', reason: '' }); setQ(''); onClose(id); }}>Open case</button></>}>
      <div className="space-y-3">
        <Field label="Student">{st ? <div className="flex items-center justify-between rounded-lg border border-navy-200 px-3 py-2 text-sm"><span>{st.name} · {className(st.grade, st.section)}</span><button type="button" className="text-navy-600 hover:underline" onClick={() => setForm({ ...form, studentId: '' })}>Change</button></div> : <><SearchBox value={q} onChange={setQ} placeholder="Type a name or student ID" />{matches.length > 0 && <ul className="mt-1 border border-navy-100 rounded-lg divide-y divide-navy-100">{matches.map((x) => <li key={x.id}><button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-navy-50" onClick={() => setForm({ ...form, studentId: x.id })}>{x.name} · {className(x.grade, x.section)} · {x.studentNo}</button></li>)}</ul>}</>}</Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Concern"><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="e.g. Academic stress" /></Field>
          <Field label="Intensity"><select className="input" value={form.intensity} onChange={(e) => setForm({ ...form, intensity: e.target.value as CounselingSummary['intensity'] })}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></Field>
        </div>
        <Field label="How it came to you"><select className="input" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value as typeof form.source })}>{(['counselor', 'student', 'teacher', 'parent'] as const).map((k) => <option key={k} value={k}>{SOURCE_LABEL[k]}</option>)}</select></Field>
        <Field label="Reason (counselors only)"><textarea className="input min-h-[70px]" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

/* ================================ Interventions & follow-ups ================================ */

export function CounselorInterventions() {
  const s = useSchool();
  const [kind, setKind] = useState('all');
  const rows = s.counseling.flatMap((c) => (c.interventions ?? []).map((iv) => ({ c, iv }))).filter((x) => kind === 'all' || x.iv.kind === kind).sort((a, b) => b.iv.date.localeCompare(a.iv.date));
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Intervention Records" subtitle="Everything recorded across cases. Add new interventions from a case." action={<select className="input py-2 text-sm" value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type"><option value="all">All types</option>{INTERVENTION_KINDS.map((k) => <option key={k}>{k}</option>)}</select>} />
      <Card>
        <Table head={['Date', 'Student', 'Type', 'Summary', 'By']} empty="No interventions recorded.">
          {rows.map(({ c, iv }) => <tr key={iv.id}><td className="whitespace-nowrap">{when(iv.date)}</td><td className="font-medium">{studentById(s, c.studentId)?.name}<span className="block text-xs text-navy-500">{c.category}</span></td><td>{iv.kind}</td><td className="text-sm text-navy-700">{iv.summary}</td><td className="text-xs">{iv.by}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

export function CounselorFollowUps() {
  const s = useSchool();
  const [showDone, setShowDone] = useState(false);
  const rows = s.counseling.filter((c) => c.status !== 'closed').flatMap((c) => (c.followUps ?? []).map((f) => ({ c, f }))).filter((x) => showDone || !x.f.done).sort((a, b) => a.f.due.localeCompare(b.f.due));
  const overdue = rows.filter((x) => !x.f.done && x.f.due < today()).length;
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Follow-up Activities" subtitle={overdue ? `${overdue} overdue` : 'Nothing overdue'} action={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> Show completed</label>} />
      <Card>
        <Table head={['Due', 'Task', 'Student', 'Case', 'Done']} empty="No follow-ups.">
          {rows.map(({ c, f }) => <tr key={f.id}><td className={`whitespace-nowrap ${!f.done && f.due < today() ? 'text-error-600 font-medium' : ''}`}>{when(f.due)}{!f.done && f.due < today() && <span className="block text-xs">Overdue</span>}</td><td>{f.task}</td><td className="font-medium">{studentById(s, c.studentId)?.name}</td><td className="text-xs text-navy-600">{c.category}</td><td><input type="checkbox" checked={f.done} onChange={(e) => actions.setCaseFollowUpDone(c.id, f.id, e.target.checked)} aria-label={`Mark "${f.task}" done`} /></td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

/* ================================ Availability & appointments ================================ */

export function CounselorAvailability() {
  const s = useSchool();
  const me = useMe();
  const [tab, setTab] = useState<'requests' | 'times'>('requests');
  const [form, setForm] = useState({ date: '', start: '13:30', end: '15:00', length: 30 });
  const [decline, setDecline] = useState<CounselingAppointment | null>(null);
  const [reason, setReason] = useState('');
  const appts = (s.appointments ?? []).filter((a) => a.date >= today() || a.status === 'requested').sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`));
  const slots = (s.counselingSlots ?? []).filter((x) => x.date >= today());
  const booked = (id: string) => (s.appointments ?? []).find((a) => a.slotId === id && ['requested', 'confirmed'].includes(a.status));
  const makeSlots = () => {
    const out: { date: string; start: string; end: string; counselorName: string }[] = [];
    const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
    const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
    for (let t = toMin(form.start); t + form.length <= toMin(form.end); t += form.length) out.push({ date: form.date, start: fmt(t), end: fmt(t + form.length), counselorName: me.name });
    actions.addSlots(out);
  };
  const confirmAll = () => { for (const a of appts.filter((x) => x.status === 'requested')) actions.setAppointmentStatus(a.id, 'confirmed'); };
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="My Availability" subtitle="Publish times students can book. Students see only free times, never who else has booked." />
      <Tabs tabs={[{ id: 'requests', label: `Appointments (${appts.filter((a) => a.status === 'requested').length} new)` }, { id: 'times', label: 'Available times' }]} value={tab} onChange={setTab} />
      {tab === 'requests' ? (
        <Card action={appts.some((a) => a.status === 'requested') && <button type="button" className="btn-secondary text-sm" onClick={confirmAll}><CheckCircle2 className="w-4 h-4" /> Confirm all requests</button>}>
          <Table head={['When', 'Student', 'Reason', 'Status', '']} empty="No appointments.">
            {appts.map((a) => { const st = studentById(s, a.studentId); return (
              <tr key={a.id}>
                <td className="whitespace-nowrap">{when(a.date)}<span className="block text-xs text-navy-500">{time12(a.start)}–{time12(a.end)}</span></td>
                <td className="font-medium">{st?.name}<span className="block text-xs text-navy-500">{st ? className(st.grade, st.section) : ''}</span></td>
                <td className="text-sm text-navy-700">{a.reason || '—'}</td>
                <td><Pill tone={a.status === 'requested' ? 'warning' : a.status === 'confirmed' ? 'success' : 'muted'}>{a.status}</Pill></td>
                <td className="whitespace-nowrap">{a.status === 'requested' && <><button type="button" className="btn-primary text-xs mr-1" onClick={() => actions.setAppointmentStatus(a.id, 'confirmed')}>Confirm</button><button type="button" className="btn-secondary text-xs" onClick={() => { setDecline(a); setReason(''); }}>Decline</button></>}{a.status === 'confirmed' && <><button type="button" className="btn-secondary text-xs mr-1" onClick={() => { actions.setAppointmentStatus(a.id, 'completed'); if (!s.counseling.some((c) => c.studentId === a.studentId && c.status !== 'closed')) actions.openCase({ studentId: a.studentId, category: 'Student-requested support', intensity: 'low', source: 'student', reason: a.reason }); }}>Mark held</button><button type="button" className="btn-ghost text-xs" onClick={() => actions.setAppointmentStatus(a.id, 'missed')}>Missed</button></>}</td>
              </tr>
            ); })}
          </Table>
        </Card>
      ) : (
        <div className="grid xl:grid-cols-[360px_1fr] gap-6">
          <Card title="Add times">
            <div className="space-y-3">
              <Field label="Date"><input type="date" className="input" min={today()} value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></Field>
              <div className="grid grid-cols-2 gap-3"><Field label="From"><input type="time" className="input" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} /></Field><Field label="Until"><input type="time" className="input" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} /></Field></div>
              <Field label="Each appointment"><select className="input" value={form.length} onChange={(e) => setForm({ ...form, length: Number(e.target.value) })}><option value={20}>20 minutes</option><option value={30}>30 minutes</option><option value={45}>45 minutes</option></select></Field>
              <button type="button" className="btn-primary w-full" disabled={!form.date || form.end <= form.start} onClick={makeSlots}><CalendarPlus className="w-4 h-4" /> Publish times</button>
            </div>
          </Card>
          <Card title={`Published times (${slots.length})`}>
            {slots.length ? (
              <div className="space-y-4">{[...new Set(slots.map((x) => x.date))].map((d) => <div key={d}><p className="text-sm font-semibold text-navy-800 mb-2">{when(d)}</p><div className="flex flex-wrap gap-2">{slots.filter((x) => x.date === d).map((x) => { const b = booked(x.id); return <span key={x.id} className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs ${b ? 'border-success-300 bg-success-50 text-success-800' : 'border-navy-200 text-navy-700'}`}>{time12(x.start)}{b ? ` · ${studentById(s, b.studentId)?.firstName}` : ''}{!b && <button type="button" className="text-navy-400 hover:text-error-600" aria-label={`Remove ${time12(x.start)} on ${when(d)}`} onClick={() => actions.removeSlot(x.id)}>×</button>}</span>; })}</div></div>)}</div>
            ) : <p className="text-sm text-navy-500">No times published. Students cannot book until you add some.</p>}
          </Card>
        </div>
      )}
      <Dialog open={!!decline} onClose={() => setDecline(null)} title="Decline appointment" footer={<><button type="button" className="btn-secondary" onClick={() => setDecline(null)}>Cancel</button><button type="button" className="btn-primary" onClick={() => { if (decline) actions.setAppointmentStatus(decline.id, 'declined', reason.trim() || 'Please choose another time.'); setDecline(null); }}>Decline</button></>}>
        <Field label="Message to the student"><input className="input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Please choose another time." /></Field>
      </Dialog>
    </div>
  );
}

/** Student: book a time with the counselor and see the status. The reason is private to the counselor. */
export function StudentCounselingAppointments() {
  const s = useSchool();
  const me = useMe();
  const st = studentById(s, studentIdForUser(me));
  const [slotId, setSlotId] = useState('');
  const [reason, setReason] = useState('');
  const [done, setDone] = useState(false);
  const mine = useMemo(() => (s.appointments ?? []).filter((a) => a.studentId === st?.id).sort((a, b) => `${b.date}${b.start}`.localeCompare(`${a.date}${a.start}`)), [s, st]);
  if (!st) return <Notice>Your student record could not be found.</Notice>;
  const taken = new Set((s.appointments ?? []).filter((a) => ['requested', 'confirmed'].includes(a.status)).map((a) => a.slotId));
  const free = (s.counselingSlots ?? []).filter((x) => x.date >= today() && !taken.has(x.id));
  const pending = mine.find((a) => ['requested', 'confirmed'].includes(a.status) && a.date >= today());
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Counseling Appointments" subtitle="Talk privately with the school counselor. Only the counselor sees why you booked." />
      {done && <Notice tone="success">Request sent. You will get a notification when the counselor confirms.</Notice>}
      {pending ? (
        <Card title="Your next appointment">
          <p className="text-sm text-navy-800"><b>{when(pending.date)}</b>, {time12(pending.start)}–{time12(pending.end)} with {s.counselingSlots?.find((x) => x.id === pending.slotId)?.counselorName ?? 'the counselor'}</p>
          <p className="mt-2"><Pill tone={pending.status === 'confirmed' ? 'success' : 'warning'}>{pending.status === 'confirmed' ? 'Confirmed' : 'Waiting for the counselor'}</Pill></p>
          <button type="button" className="btn-secondary text-sm mt-3" onClick={() => actions.setAppointmentStatus(pending.id, 'cancelled', 'Cancelled by the student')}>Cancel this appointment</button>
        </Card>
      ) : (
        <Card title="Book a time">
          {free.length ? (
            <div className="space-y-4">
              {[...new Set(free.map((x) => x.date))].slice(0, 6).map((d) => <div key={d}><p className="text-sm font-semibold text-navy-800 mb-2">{when(d)}</p><div className="flex flex-wrap gap-2">{free.filter((x) => x.date === d).map((x) => <button key={x.id} type="button" onClick={() => setSlotId(x.id)} className={`rounded-lg border px-3 py-1.5 text-sm ${slotId === x.id ? 'bg-navy-800 text-white border-navy-800' : 'border-navy-200 text-navy-700 hover:bg-navy-50'}`}>{time12(x.start)}</button>)}</div></div>)}
              <Field label="What would you like to talk about? (optional, private)"><textarea className="input min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
              <button type="button" className="btn-primary" disabled={!slotId} onClick={() => { actions.requestAppointment(st.id, slotId, reason.trim()); setSlotId(''); setReason(''); setDone(true); }}><CalendarCheck className="w-4 h-4" /> Request this time</button>
            </div>
          ) : <p className="text-sm text-navy-500">The counselor has no free times published right now. Please check again later or visit the counseling office.</p>}
        </Card>
      )}
      {mine.length > 0 && (
        <Card title="History">
          <Table head={['When', 'Status', 'Message']}>{mine.map((a) => <tr key={a.id}><td>{when(a.date)}, {time12(a.start)}</td><td><Pill tone={a.status === 'confirmed' || a.status === 'completed' ? 'success' : a.status === 'requested' ? 'warning' : 'muted'}>{a.status}</Pill></td><td className="text-sm text-navy-600">{a.note ?? '—'}</td></tr>)}</Table>
        </Card>
      )}
      <p className="text-xs text-navy-500 flex items-center gap-1.5"><AlertTriangle className="w-3.5 h-3.5" /> If you are in danger or need help right away, tell any teacher or go to the Principal's office.</p>
    </div>
  );
}
