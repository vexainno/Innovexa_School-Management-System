import { useMemo, useState } from 'react';
import { AlertTriangle, BellRing, BookOpen, Download, FlaskConical, Info, ShieldCheck, Sparkles, Users } from 'lucide-react';
import type { Role } from '@/types';
import type { SchoolState, SchoolStudent } from '@/store/types';
import { actions, activeStudents, className, feeAccount, fmtDate, money, staffName } from '@/store/store';
import { downloadCsv } from '@/store/files';
import { Card, Dialog, Field, Header, Meter, Notice, Pill, SearchBox, Stat, Table, Tabs } from '@/components/kit';
import {
  academicInsights, analyticsSettings, attendanceInsights, BAND_LABEL, bandTone, enrollmentForecast, featureTableCsv, feeInsights,
  isSimulated, itemAnalysis, libraryInsights, MODEL_ACCESS, modelEnabled, MODELS, punctualityInsights, reasonText, useRisks,
  type Band, type ModelId, type StudentRisk,
} from '@/analytics';
import { useMe, type PageProps } from './shared';

type TabId = 'early-warning' | 'non-return' | 'attendance' | 'academic' | 'items' | 'fees' | 'enrollment' | 'staff' | 'library' | 'models';

const TAB_LABEL: Record<TabId, string> = {
  'early-warning': 'Early warning', 'non-return': 'Non-return risk', attendance: 'Attendance', academic: 'Academic results',
  items: 'Question analysis', fees: 'Fees', enrollment: 'Enrollment forecast', staff: 'Staff punctuality', library: 'Library', models: 'How the models work',
};

const TABS_FOR: Partial<Record<Role, TabId[]>> = {
  principal: ['early-warning', 'non-return', 'attendance', 'academic', 'fees', 'enrollment', 'staff', 'library', 'models'],
  vice_principal: ['early-warning', 'attendance', 'staff'],
  academic_officer: ['early-warning', 'academic', 'items', 'attendance', 'models'],
  dean: ['early-warning', 'attendance'],
  counselor: ['early-warning', 'non-return', 'attendance', 'models'],
  teacher: ['early-warning', 'attendance', 'items'],
  registrar: ['enrollment', 'non-return', 'models'],
  finance: ['fees', 'models'],
  librarian: ['library'],
  super_admin: ['models'],
};
const CAN_CONFIGURE: Role[] = ['principal', 'academic_officer'];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const BAND_COLOR: Record<Band, string> = { high: '#dc2626', watch: '#d97706', low: '#16a34a' };

function HBar({ label, value, max = 100, suffix = '%', color, sub }: { label: string; value: number; max?: number; suffix?: string; color?: string; sub?: string }) {
  return (
    <div className="grid grid-cols-[130px_1fr_72px] items-center gap-3">
      <span className="text-sm text-navy-700 truncate" title={label}>{label}</span>
      <Meter value={(value / Math.max(1, max)) * 100} tone={color} />
      <span className="text-sm text-navy-800 text-right tabular-nums">{value}{suffix}{sub && <span className="block text-[11px] text-navy-400">{sub}</span>}</span>
    </div>
  );
}

/** Students a role may see: teachers only see the class sections they teach. */
function useScope() {
  const me = useMe();
  const { school, risks } = useRisks();
  const scoped = useMemo(() => {
    const mine = new Set(school.assignments.filter((a) => a.teacherId === me.id).map((a) => `${a.grade}${a.section}`));
    const inScope = (st: SchoolStudent) => me.role !== 'teacher' || mine.has(`${st.grade}${st.section}`);
    return { risks: risks.filter((r) => inScope(r.student)), students: activeStudents(school).filter(inScope) };
  }, [school, risks, me.id, me.role]);
  return { me, school, ...scoped };
}

export function InsightsHub({ param }: PageProps) {
  const me = useMe();
  const tabs = TABS_FOR[me.role] ?? [];
  const initial = tabs.includes(param as TabId) ? (param as TabId) : tabs[0];
  const [tab, setTab] = useState<TabId>(initial);
  if (!tabs.length) return <Notice>Insights are not available for your role.</Notice>;
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title={me.role === 'teacher' ? 'Class Insights' : 'Insights'} subtitle={me.role === 'teacher' ? 'Patterns in the classes you teach, so you can act early.' : 'What the school\'s records show, and which students may need attention first.'} />
      {tabs.length > 1 && <Tabs tabs={tabs.map((id) => ({ id, label: TAB_LABEL[id] }))} value={tab} onChange={setTab} />}
      {tab === 'early-warning' && <RiskTab modelId="early_warning" />}
      {tab === 'non-return' && <RiskTab modelId="dropout" />}
      {tab === 'attendance' && <AttendanceTab />}
      {tab === 'academic' && <AcademicTab />}
      {tab === 'items' && <ItemsTab />}
      {tab === 'fees' && <FeesTab />}
      {tab === 'enrollment' && <EnrollmentTab />}
      {tab === 'staff' && <StaffTab />}
      {tab === 'library' && <LibraryTab />}
      {tab === 'models' && <ModelsTab />}
    </div>
  );
}

/* ------------------------------ Risk lists ------------------------------ */

function SimulatedNotice({ id }: { id: ModelId }) {
  const m = MODELS[id];
  if (!isSimulated(m)) return null;
  return (
    <Notice tone="warning">
      <span className="inline-flex items-start gap-2"><FlaskConical className="w-4 h-4 mt-0.5 shrink-0" />
        <span>This model was trained on simulated school history because the school does not yet have a full year of its own records. Treat it as a prompt to check in with a student, not as a finding. It will be retrained on the school's own records after the first full term.</span>
      </span>
    </Notice>
  );
}

function PredictiveOff({ id, school }: { id: ModelId; school: SchoolState }) {
  const a = analyticsSettings(school);
  return (
    <Card>
      <div className="flex items-start gap-3 text-sm text-navy-700">
        <Info className="w-5 h-5 text-navy-500 shrink-0" />
        <p>{!MODELS[id].approved_for_use ? `${MODELS[id].name} did not pass its release checks (it must beat the simple rule and show no fairness gap), so it is not shown.` : !a.predictive ? 'Predictive insights are switched off for this school. Attendance, results and fee analytics are still available.' : `${MODELS[id].name} is switched off for this school.`}</p>
      </div>
    </Card>
  );
}

const ACTION_LABEL = { conversation: 'Had a conversation', referred_counselor: 'Referred to the counselor', contacted_guardian: 'Contacted the guardian', no_action_needed: 'Reviewed — no action needed' } as const;

function RiskTab({ modelId }: { modelId: ModelId }) {
  const { me, school, risks } = useScope();
  const model = MODELS[modelId];
  const [grade, setGrade] = useState<number | 'all'>('all');
  const [section, setSection] = useState<string>('all');
  const [bands, setBands] = useState<'flagged' | Band | 'all'>('flagged');
  const [q, setQ] = useState('');
  const [open, setOpen] = useState<StudentRisk | null>(null);
  if (!MODEL_ACCESS[modelId].includes(me.role)) return <Notice>This view is not available for your role.</Notice>;
  if (!modelEnabled(school, modelId)) return <PredictiveOff id={modelId} school={school} />;

  const scored = risks.filter((r) => r.scores[modelId]);
  const reviews = school.riskReviews ?? [];
  const lastReview = (id: string) => reviews.find((r) => r.studentId === id && r.modelId === modelId);
  const grades = [...new Set(scored.map((r) => r.student.grade))].sort((a, b) => a - b);
  const sections = grade === 'all' ? [] : [...new Set(scored.filter((r) => r.student.grade === grade).map((r) => r.student.section))].sort();
  const list = scored
    .filter((r) => (grade === 'all' || r.student.grade === grade) && (section === 'all' || r.student.section === section))
    .filter((r) => { const b = r.scores[modelId]!.band; return bands === 'all' || (bands === 'flagged' ? b !== 'low' : b === bands); })
    .filter((r) => !q || `${r.student.name} ${r.student.studentNo}`.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.scores[modelId]!.probability - a.scores[modelId]!.probability);
  const count = (b: Band) => scored.filter((r) => r.scores[modelId]!.band === b).length;
  const reviewed30 = new Set(reviews.filter((r) => r.modelId === modelId && Date.now() - Date.parse(r.at) < 30 * 86_400_000).map((r) => r.studentId));
  const flaggedIds = scored.filter((r) => r.scores[modelId]!.band !== 'low').map((r) => r.student.id);
  const byGrade = grades.map((g) => { const l = scored.filter((r) => r.student.grade === g); return { label: `Grade ${g}`, values: (['high', 'watch', 'low'] as Band[]).map((b) => l.filter((r) => r.scores[modelId]!.band === b).length) }; });

  return (
    <div className="space-y-6">
      <SimulatedNotice id={modelId} />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="High" value={count('high')} tone="error" sub="talk to these students first" onClick={() => setBands('high')} icon={<AlertTriangle className="w-5 h-5" />} />
        <Stat label="Watch" value={count('watch')} tone="warning" sub="check in this week" onClick={() => setBands('watch')} />
        <Stat label="Flagged students reviewed" value={`${flaggedIds.filter((id) => reviewed30.has(id)).length} / ${flaggedIds.length}`} sub="in the last 30 days" icon={<Users className="w-5 h-5" />} />
        <Stat label="How often it is right" value={pct(model.metrics.bands_on_test.high.precision)} sub="of High-band students truly struggled (test year)" icon={<ShieldCheck className="w-5 h-5" />} />
      </div>

      <div className="grid lg:grid-cols-[1fr_340px] gap-6">
        <Card title={modelId === 'early_warning' ? 'Students who may fail this period' : 'Students who may not return next year'} subtitle={model.question}>
          <div className="flex flex-wrap items-end gap-3 mb-4">
            <label className="block"><span className="label">Grade</span><select className="input" value={grade} onChange={(e) => { setGrade(e.target.value === 'all' ? 'all' : Number(e.target.value)); setSection('all'); }}><option value="all">All grades</option>{grades.map((g) => <option key={g} value={g}>Grade {g}</option>)}</select></label>
            <label className="block"><span className="label">Section</span><select className="input" value={section} disabled={grade === 'all'} onChange={(e) => setSection(e.target.value)}><option value="all">All sections</option>{sections.map((x) => <option key={x} value={x}>Section {x}</option>)}</select></label>
            <label className="block"><span className="label">Risk</span><select className="input" value={bands} onChange={(e) => setBands(e.target.value as typeof bands)}><option value="flagged">High and Watch</option><option value="high">High only</option><option value="watch">Watch only</option><option value="all">Everyone</option></select></label>
            <div className="flex-1 min-w-[180px]"><SearchBox value={q} onChange={setQ} placeholder="Search name or ID" /></div>
          </div>
          <Table head={['Student', 'Class', 'Risk', 'Why', 'Last review', '']} empty="No students match these filters.">
            {list.slice(0, 200).map((r) => {
              const sc = r.scores[modelId]!; const rev = lastReview(r.student.id);
              return (
                <tr key={r.student.id}>
                  <td><p className="font-medium text-navy-900">{r.student.name}</p><p className="text-xs font-mono text-navy-500">{r.student.studentNo}</p></td>
                  <td className="whitespace-nowrap">{className(r.student.grade, r.student.section)}</td>
                  <td><Pill tone={bandTone(sc.band)}>{BAND_LABEL[sc.band]}</Pill><p className="text-xs text-navy-500 mt-1">{pct(sc.probability)}</p></td>
                  <td><ul className="text-xs text-navy-700 space-y-0.5">{sc.reasons.length ? sc.reasons.map((c) => <li key={c.key}>• {reasonText(c)}</li>) : <li className="text-navy-400">No single factor stands out</li>}</ul></td>
                  <td className="text-xs text-navy-600">{rev ? <>{ACTION_LABEL[rev.action]}<br /><span className="text-navy-400">{fmtDate(rev.at)} · {rev.byName}</span></> : <span className="text-navy-400">Not reviewed</span>}</td>
                  <td><button type="button" className="btn-secondary text-xs" onClick={() => setOpen(r)}>Review</button></td>
                </tr>
              );
            })}
          </Table>
          {list.length > 200 && <p className="text-xs text-navy-500 mt-2">Showing the 200 highest. Filter by grade to see the rest.</p>}
        </Card>
        <div className="space-y-6">
          <Card title="By grade"><StackedRows rows={byGrade} /></Card>
          <Card title="What drives the score">
            <ul className="space-y-2">
              {[...model.features].sort((a, b) => Math.abs(b.coef) - Math.abs(a.coef)).map((f) => (
                <li key={f.key} className="text-sm"><div className="flex justify-between gap-2"><span className="text-navy-700">{f.label}{scored.every((r) => r.features[f.key] == null) && <span className="block text-[11px] text-navy-400">not on record yet — everyone gets the average</span>}</span><span className="text-xs text-navy-500">{f.coef < 0 ? 'lower → more risk' : 'higher → more risk'}</span></div><Meter value={(Math.abs(f.coef) / Math.max(...model.features.map((x) => Math.abs(x.coef)))) * 100} /></li>
              ))}
            </ul>
          </Card>
          <p className="text-xs text-navy-500">Students and parents never see these scores. A score suggests who to talk to; it never decides promotion, discipline or fees.</p>
        </div>
      </div>
      <ReviewDialog risk={open} modelId={modelId} onClose={() => setOpen(null)} school={school} />
    </div>
  );
}

function StackedRows({ rows }: { rows: { label: string; values: number[] }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.values.reduce((a, b) => a + b, 0)));
  return (
    <div className="space-y-2">
      <div className="flex gap-3 text-xs text-navy-600 mb-2">{(['high', 'watch', 'low'] as Band[]).map((b) => <span key={b} className="inline-flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-sm" style={{ background: BAND_COLOR[b] }} />{BAND_LABEL[b]}</span>)}</div>
      {rows.map((r) => {
        const total = r.values.reduce((a, b) => a + b, 0);
        return (
          <div key={r.label} className="grid grid-cols-[64px_1fr_32px] items-center gap-2">
            <span className="text-xs text-navy-700">{r.label}</span>
            <span className="flex h-5 rounded overflow-hidden bg-navy-50" style={{ width: `${(total / max) * 100}%` }}>{r.values.map((v, i) => v > 0 && <span key={i} title={`${BAND_LABEL[(['high', 'watch', 'low'] as Band[])[i]]}: ${v}`} style={{ width: `${(v / total) * 100}%`, background: BAND_COLOR[(['high', 'watch', 'low'] as Band[])[i]] }} />)}</span>
            <span className="text-xs text-navy-500 text-right">{total}</span>
          </div>
        );
      })}
    </div>
  );
}

function ReviewDialog({ risk, modelId, onClose, school }: { risk: StudentRisk | null; modelId: ModelId; onClose: () => void; school: SchoolState }) {
  const me = useMe();
  const [action, setAction] = useState<keyof typeof ACTION_LABEL>('conversation');
  const [note, setNote] = useState('');
  const [saved, setSaved] = useState(false);
  const sc = risk?.scores[modelId];
  const history = risk ? (school.riskReviews ?? []).filter((r) => r.studentId === risk.student.id) : [];
  const close = () => { setSaved(false); setNote(''); setAction('conversation'); onClose(); };
  const maxEffect = sc ? Math.max(0.01, ...sc.contributions.map((c) => Math.abs(c.effect))) : 1;
  return (
    <Dialog open={!!risk} onClose={close} title={risk ? `${risk.student.name} — ${className(risk.student.grade, risk.student.section)}` : ''} wide
      footer={!saved && <><button type="button" className="btn-secondary" onClick={close}>Close</button><button type="button" className="btn-primary" onClick={() => { if (!risk || !sc) return; actions.logRiskReview({ studentId: risk.student.id, modelId, band: sc.band, action, note: note.trim(), by: me.id, byName: me.name, byRole: me.role }); setSaved(true); }}>Save review</button></>}>
      {risk && sc && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3"><Pill tone={bandTone(sc.band)}>{BAND_LABEL[sc.band]} risk</Pill><span className="text-sm text-navy-600">{pct(sc.probability)} estimated chance · {MODELS[modelId].name}</span></div>
          <div>
            <p className="label">What pushed the score up or down</p>
            <ul className="space-y-1.5">
              {[...sc.contributions].sort((a, b) => b.effect - a.effect).map((c) => (
                <li key={c.key} className="grid grid-cols-[1fr_140px] items-center gap-3 text-sm">
                  <span className="text-navy-700">{reasonText(c)}</span>
                  <span className="flex h-2.5 bg-navy-50 rounded overflow-hidden">
                    <span className="w-1/2 flex justify-end">{c.effect < 0 && <span className="h-full bg-success-500" style={{ width: `${(-c.effect / maxEffect) * 100}%` }} />}</span>
                    <span className="w-1/2">{c.effect > 0 && <span className="block h-full bg-error-500" style={{ width: `${(c.effect / maxEffect) * 100}%` }} />}</span>
                  </span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-navy-500 mt-2">Red raises the risk, green lowers it.</p>
          </div>
          {saved ? <Notice tone="success">Review saved{action === 'referred_counselor' ? ' and the counselor was notified' : ''}.</Notice> : (
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="What did you do?"><select className="input" value={action} onChange={(e) => setAction(e.target.value as typeof action)}>{Object.entries(ACTION_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Field label="Note (optional)"><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Agreed weekly check-in" /></Field>
            </div>
          )}
          {history.length > 0 && (
            <div><p className="label">Earlier reviews</p><ul className="space-y-1 text-sm">{history.map((h) => <li key={h.id} className="text-navy-700">{fmtDate(h.at)} · {h.byName}: {ACTION_LABEL[h.action]}{h.note && ` — ${h.note}`}</li>)}</ul></div>
          )}
        </div>
      )}
    </Dialog>
  );
}

/* ------------------------------ Attendance ------------------------------ */

function AttendanceTab() {
  const { me, school, students } = useScope();
  const a = useMemo(() => attendanceInsights(school, students), [school, students]);
  const worstDay = [...a.byWeekday].sort((x, y) => x.rate - y.rate)[0];
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Attendance rate" value={a.recordedDays ? `${a.rate}%` : '—'} sub={a.recordedDays ? `${a.recordedDays} of the last ${a.days} school days have registers` : 'No registers taken yet'} />
        <Stat label="Chronically absent" value={a.chronic.length} tone={a.chronic.length ? 'warning' : 'success'} sub="missed 10% of days or more" />
        <Stat label="Lowest day" value={worstDay?.day ?? '—'} sub={worstDay ? `${worstDay.rate}% attendance` : ''} />
        <Stat label="Late arrivals" value={a.counts.late} sub={`${a.counts.absent} absences`} />
      </div>
      <div className="grid lg:grid-cols-3 gap-6">
        <Card title={me.role === 'teacher' ? 'By class' : 'By grade'}>
          <div className="space-y-2">{(me.role === 'teacher' ? a.bySection.map((x) => ({ label: className(x.grade, x.section), rate: x.rate })) : a.byGrade.map((x) => ({ label: `Grade ${x.grade}`, rate: x.rate }))).map((x) => <HBar key={x.label} label={x.label} value={x.rate} color={x.rate < 85 ? '#d97706' : undefined} />)}</div>
        </Card>
        <Card title="By day of the week" subtitle="A weak day often points to a timetable or transport problem.">
          <div className="space-y-2">{a.byWeekday.map((x) => <HBar key={x.day} label={x.day} value={x.rate} color={x.day === worstDay?.day ? '#d97706' : undefined} />)}</div>
        </Card>
        <Card title="Week by week">
          <div className="space-y-2">{a.weekly.map((x) => <HBar key={x.week} label={`Week of ${fmtDate(x.week)}`} value={x.rate} />)}</div>
        </Card>
      </div>
      <Card title="Chronically absent students" subtitle="Missed at least 10% of school days in the period shown. Contact the guardian early.">
        <Table head={['Student', 'Class', 'Days missed', 'Late', 'Attendance', 'Guardian']} empty="No student is chronically absent.">
          {a.chronic.slice(0, 100).map((c) => (
            <tr key={c.student.id}><td className="font-medium">{c.student.name}</td><td>{className(c.student.grade, c.student.section)}</td><td>{c.absentDays} of {c.recorded} recorded</td><td>{c.lateDays}</td><td><Pill tone={c.rate < 80 ? 'error' : 'warning'}>{c.rate}%</Pill></td><td className="text-xs">{c.student.guardianName}<br /><span className="text-navy-500">{c.student.guardianPhone}</span></td></tr>
          ))}
        </Table>
      </Card>
      {me.role !== 'teacher' && (
        <Card title="By class section">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-x-8 gap-y-2">{a.bySection.map((x) => <HBar key={`${x.grade}${x.section}`} label={className(x.grade, x.section)} value={x.rate} color={x.rate < 85 ? '#d97706' : undefined} />)}</div>
        </Card>
      )}
    </div>
  );
}

/* ------------------------------ Academic ------------------------------ */

function AcademicTab() {
  const { school } = useScope();
  const a = useMemo(() => academicInsights(school), [school]);
  const subjectAvg = new Map(a.subjects.map((x) => [x.subject, x.passRate]));
  const lagging = a.sections.filter((x) => x.passRate < (subjectAvg.get(x.subject) ?? 0) - 15).sort((x, y) => x.passRate - y.passRate);
  const maxBin = Math.max(1, ...a.distribution.map((b) => b.count));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="School average" value={a.schoolAverage} sub={`${a.students} students with marks`} />
        <Stat label="Passing overall" value={`${a.passRate}%`} sub={`pass mark ${school.grading.passMark}`} tone={a.passRate < 70 ? 'warning' : 'success'} />
        <Stat label="Hardest subject" value={a.subjects[0]?.subject ?? '—'} sub={a.subjects[0] ? `${a.subjects[0].passRate}% passing` : ''} />
        <Stat label="Classes well below their subject" value={lagging.length} sub="pass rate 15+ points lower" tone={lagging.length ? 'warning' : 'success'} />
      </div>
      <div className="grid lg:grid-cols-2 gap-6">
        <Card title="Spread of student averages">
          <div className="flex items-end gap-3 h-48 border-b border-navy-200 px-2">
            {a.distribution.map((b) => <div key={b.label} className="flex-1 flex flex-col items-center justify-end h-full"><span className="text-xs text-navy-600 mb-1">{b.count}</span><div className="w-full max-w-[48px] rounded-t" style={{ height: `${(b.count / maxBin) * 100}%`, background: b.below ? '#dc2626' : '#243d6f', minHeight: b.count ? 3 : 0 }} /></div>)}
          </div>
          <div className="flex gap-3 px-2 mt-2">{a.distribution.map((b) => <span key={b.label} className="flex-1 text-center text-xs text-navy-500">{b.label}</span>)}</div>
          <p className="text-xs text-navy-500 mt-2">Red bars are below the pass mark.</p>
        </Card>
        <Card title="Subjects, hardest first">
          <Table head={['Subject', 'Average', 'Passing', 'Spread']}>
            {a.subjects.map((x) => <tr key={x.subject}><td className="font-medium">{x.subject}</td><td>{x.average}</td><td><div className="w-28"><Meter value={x.passRate} tone={x.passRate < 70 ? '#d97706' : undefined} /></div><span className="text-xs text-navy-500">{x.passRate}%</span></td><td className="text-xs text-navy-600">±{x.spread}</td></tr>)}
          </Table>
        </Card>
      </div>
      <Card title="Classes well below the rest of their subject" subtitle="Worth a conversation with the teacher about pacing, materials or support — not a judgment on the teacher.">
        <Table head={['Class', 'Subject', 'Teacher', 'Average', 'Passing', 'Subject passing']} empty="No class is far below the rest of its subject.">
          {lagging.map((x) => <tr key={`${x.grade}${x.section}${x.subject}`}><td>{className(x.grade, x.section)}</td><td>{x.subject}</td><td>{staffName(school, x.teacherId)}</td><td>{x.average}</td><td><Pill tone="warning">{x.passRate}%</Pill></td><td>{subjectAvg.get(x.subject)}%</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

/* ------------------------------ Question analysis ------------------------------ */

function ItemsTab() {
  const { me, school } = useScope();
  const quizzes = school.tasks.filter((t) => t.kind === 'quiz' && t.status !== 'draft' && (me.role !== 'teacher' || t.teacherId === me.id));
  const withSubs = quizzes.filter((t) => school.submissions.some((x) => x.taskId === t.id && x.status !== 'in_progress'));
  const [id, setId] = useState(withSubs[0]?.id ?? '');
  const task = quizzes.find((t) => t.id === id);
  const r = task ? itemAnalysis(school, task) : null;
  return (
    <div className="space-y-6">
      <Card>
        {quizzes.length ? (
          <label className="block sm:w-[420px]"><span className="label">Online assessment</span>
            <select className="input" value={id} onChange={(e) => setId(e.target.value)}><option value="">Choose…</option>{quizzes.map((t) => <option key={t.id} value={t.id}>{t.title} — {className(t.grade, t.section)} · {school.submissions.filter((x) => x.taskId === t.id && x.status !== 'in_progress').length} submitted</option>)}</select>
          </label>
        ) : <p className="text-sm text-navy-500">No online assessments yet. Question analysis appears once students have taken one.</p>}
      </Card>
      {task && r && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <Stat label="Submissions" value={r.submissions} />
            <Stat label="Average score" value={r.averagePercent == null ? '—' : `${r.averagePercent}%`} />
            <Stat label="Questions to check" value={r.items.filter((x) => x.flags.some((f) => !f.startsWith('Very easy') && f !== 'Not marked yet')).length} tone="warning" />
            <Stat label="Questions" value={r.items.length} />
          </div>
          {r.submissions < 6 && <Notice>Discrimination needs at least 6 submissions; only difficulty is shown until then.</Notice>}
          <Card title="Question by question" subtitle="Difficulty = share who got it right. Discrimination = how much better the strongest quarter did than the weakest (above 0.3 is good; below 0 usually means a wrong answer key).">
            <div className="space-y-4">
              {r.items.map((it) => (
                <div key={it.id} className="rounded-lg border border-navy-100 p-4">
                  <div className="flex flex-wrap justify-between gap-2"><p className="text-sm font-medium text-navy-900">{it.number}. {it.text}</p><span className="text-xs text-navy-500">{it.points} marks · {it.type.replace('_', '/')}</span></div>
                  <div className="grid sm:grid-cols-2 gap-4 mt-3">
                    <div><p className="text-xs text-navy-500 mb-1">Got it right</p>{it.correctRate == null ? <span className="text-sm text-navy-400">—</span> : <><Meter value={it.correctRate} tone={it.correctRate < 30 ? '#dc2626' : it.correctRate > 90 ? '#16a34a' : undefined} /><span className="text-xs text-navy-600">{it.correctRate}%</span></>}</div>
                    <div><p className="text-xs text-navy-500 mb-1">Discrimination</p><span className={`text-sm font-medium ${it.discrimination != null && it.discrimination < 0 ? 'text-error-600' : 'text-navy-800'}`}>{it.discrimination ?? '—'}</span></div>
                  </div>
                  {it.options && <div className="flex flex-wrap gap-2 mt-3">{it.options.map((o) => <span key={o.label} className={`text-xs rounded px-2 py-1 border ${o.correct ? 'border-success-500 bg-success-50 text-success-700' : 'border-navy-100 text-navy-600'}`}>{o.label}: {o.picked}</span>)}</div>}
                  {it.flags.length > 0 && <ul className="mt-2 space-y-0.5">{it.flags.map((f) => <li key={f} className="text-xs text-warning-700">⚑ {f}</li>)}</ul>}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </div>
  );
}

/* ------------------------------ Fees ------------------------------ */

function FeesTab() {
  const { me, school, risks } = useScope();
  const f = useMemo(() => feeInsights(school), [school]);
  const cur = school.school.currency;
  const [sent, setSent] = useState<Set<string>>(new Set());
  const enabled = modelEnabled(school, 'fee_default');
  const priority = enabled ? risks.filter((r) => r.scores.fee_default && r.scores.fee_default.band !== 'low' && r.features.fee_arrears! > 0).sort((a, b) => b.scores.fee_default!.probability - a.scores.fee_default!.probability) : [];
  const maxMonth = Math.max(1, ...f.monthly.map((m) => m.amount));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Collected this year" value={`${f.collectionRate}%`} sub={`${money(f.paid, cur)} of ${money(f.net, cur)}`} />
        <Stat label="Outstanding" value={money(f.outstanding, cur)} tone="warning" />
        <Stat label="Expected by month end" value={money(f.forecast.expected, cur)} sub={`likely ${money(f.forecast.low, cur)} – ${money(f.forecast.high, cur)}`} />
        <Stat label="Over 60 days overdue" value={money(f.buckets[3].amount, cur)} sub={`${f.buckets[3].students} students`} tone={f.buckets[3].students ? 'error' : 'success'} />
      </div>
      <div className="grid lg:grid-cols-3 gap-6">
        <Card title="Unpaid balances by age">
          <div className="space-y-2">{f.buckets.map((b, i) => <HBar key={b.label} label={b.label} value={Math.round(b.amount)} max={Math.max(...f.buckets.map((x) => x.amount))} suffix="" sub={`${b.students} students`} color={i === 3 ? '#dc2626' : i === 2 ? '#d97706' : undefined} />)}</div>
        </Card>
        <Card title="Collections by month">
          <div className="space-y-2">{f.monthly.map((m) => <HBar key={m.month} label={new Date(`${m.month}-15`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })} value={Math.round(m.amount)} max={maxMonth} suffix="" />)}</div>
        </Card>
        <Card title="Collection rate by grade">
          <div className="space-y-2">{f.byGrade.map((g) => <HBar key={g.grade} label={`Grade ${g.grade}`} value={g.rate} color={g.rate < 60 ? '#d97706' : undefined} />)}</div>
        </Card>
      </div>
      <Card title="Month-end forecast" subtitle="How the estimate is made">
        <p className="text-sm text-navy-700">{money(f.forecast.collectedSoFar, cur)} collected so far this month. Over the last 40 school days the school received about {money(f.forecast.dailyRate, cur)} per school day; with {f.forecast.remainingSchoolDays} school days left, the month should end near {money(f.forecast.expected, cur)}. The range covers 80% of likely outcomes.</p>
      </Card>
      {MODEL_ACCESS.fee_default.includes(me.role) && (enabled ? (
        <Card title="Who to remind first" subtitle="Guardians most likely to fall further behind. The reminder states the balance only; the risk score is never shared.">
          <SimulatedNotice id="fee_default" />
          <div className="mt-4"><Table head={['Student', 'Class', 'Owed', 'Risk', 'Why', '']} empty="No overdue accounts are at risk.">
            {priority.slice(0, 60).map((r) => {
              const sc = r.scores.fee_default!; const acc = feeAccount(school, r.student.id);
              const overdue = Math.round((r.features.fee_arrears ?? 0) * Math.max(0, acc.charged - acc.concessions));
              return (
                <tr key={r.student.id}>
                  <td className="font-medium">{r.student.name}<p className="text-xs text-navy-500">{r.student.guardianName} · {r.student.guardianPhone}</p></td>
                  <td>{className(r.student.grade, r.student.section)}</td>
                  <td className="text-sm whitespace-nowrap">{money(overdue, cur)} overdue<p className="text-xs text-navy-500">{money(acc.balance, cur)} left this year</p></td>
                  <td><Pill tone={bandTone(sc.band)}>{BAND_LABEL[sc.band]}</Pill></td>
                  <td><ul className="text-xs text-navy-700">{sc.reasons.map((c) => <li key={c.key}>• {reasonText(c)}</li>)}</ul></td>
                  <td>{sent.has(r.student.id) ? <span className="text-xs text-success-700">Reminder sent</span> : <button type="button" className="btn-secondary text-xs" onClick={() => { actions.notifyParent(r.student.id, 'School fee reminder', `Dear ${r.student.guardianName}, ${r.student.name}'s school fees have an overdue balance. Please pay at the Finance Office, by bank deposit or online from your parent portal. Thank you.`); setSent(new Set(sent).add(r.student.id)); }}><BellRing className="w-3.5 h-3.5" /> Remind</button>}</td>
                </tr>
              );
            })}
          </Table></div>
        </Card>
      ) : <PredictiveOff id="fee_default" school={school} />)}
    </div>
  );
}

/* ------------------------------ Enrollment ------------------------------ */

function EnrollmentTab() {
  const { me, school, risks } = useScope();
  const nonReturn = useMemo(() => new Map(risks.filter((r) => r.scores.dropout).map((r) => [r.student.id, r.scores.dropout!.probability])), [risks]);
  const rows = useMemo(() => enrollmentForecast(school, nonReturn), [school, nonReturn]);
  const total = rows.reduce((a, r) => a + r.projected, 0);
  const now = rows.reduce((a, r) => a + r.current, 0);
  const expectedLeavers = [...nonReturn.values()].reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Students now" value={now} />
        <Stat label="Projected next year" value={total} sub={`${total >= now ? '+' : ''}${total - now} students`} />
        <Stat label="Expected not to return" value={nonReturn.size ? Math.round(expectedLeavers) : '—'} sub={nonReturn.size ? 'outside the graduating class' : 'model switched off'} tone="warning" />
        <Stat label="Sections to add" value={rows.reduce((a, r) => a + Math.max(0, r.sectionsNeeded - r.sectionsNow), 0)} sub="at 40 students per section" />
      </div>
      <Card title="Next year, grade by grade" subtitle="Students continuing from the grade below (weighted by each student's chance of returning) plus expected admissions.">
        <Table head={['Grade', 'Now', 'Continuing from below', 'Admissions', 'Projected', 'Sections now', 'Sections needed']}>
          {rows.map((r) => <tr key={r.grade}><td className="font-medium">Grade {r.grade}</td><td>{r.current}</td><td>{r.continuing}</td><td>{r.admissions}</td><td className="font-semibold">{r.projected}</td><td>{r.sectionsNow}</td><td>{r.sectionsNeeded > r.sectionsNow ? <Pill tone="warning">{r.sectionsNeeded}</Pill> : r.sectionsNeeded}</td></tr>)}
        </Table>
        <p className="text-xs text-navy-500 mt-3">The graduating grade leaves; admissions use approved applications plus pending ones at this year's approval rate, or the usual intake if that is higher.</p>
      </Card>
      {me.role === 'registrar' && !modelEnabled(school, 'dropout') && <PredictiveOff id="dropout" school={school} />}
    </div>
  );
}

/* ------------------------------ Staff ------------------------------ */

function StaffTab() {
  const { school } = useScope();
  const p = useMemo(() => punctualityInsights(school), [school]);
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="On time" value={p.onTimeRate == null ? '—' : `${p.onTimeRate}%`} sub={`of teacher arrivals, last ${p.days} school days`} />
        <Stat label="Teachers often late" value={p.rows.filter((r) => r.onTimeRate != null && r.onTimeRate < 80).length} tone="warning" sub="on time less than 80%" />
        <Stat label="Lessons covered" value={p.rows.reduce((a, r) => a + r.covered, 0)} sub="by substitutes" />
        <Stat label="School starts" value={p.schoolStart} />
      </div>
      <Card title="Teacher by teacher" subtitle="Lowest on-time rate first. Use for support conversations, not as a ranking.">
        <Table head={['Teacher', 'On time', 'Late', 'Absent', 'Leave', 'Avg minutes late', 'Covered for others', 'Needed cover']} empty="No teacher attendance recorded yet.">
          {p.rows.filter((r) => r.recorded).map((r) => <tr key={r.teacher.id}><td className="font-medium">{r.teacher.name}</td><td>{r.onTimeRate == null ? '—' : <Pill tone={r.onTimeRate < 80 ? 'warning' : 'success'}>{r.onTimeRate}%</Pill>}</td><td>{r.late}</td><td>{r.absent}</td><td>{r.on_leave}</td><td>{r.avgMinutesLate || '—'}</td><td>{r.covered}</td><td>{r.neededCover}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

/* ------------------------------ Library ------------------------------ */

function LibraryTab() {
  const { school } = useScope();
  const l = useMemo(() => libraryInsights(school), [school]);
  const maxM = Math.max(1, ...l.monthly.map((m) => m.loans));
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <Stat label="Students borrowing" value={`${l.activeBorrowerShare}%`} sub="borrowed in the last 90 days" icon={<BookOpen className="w-5 h-5" />} />
        <Stat label="On loan" value={l.onLoan} />
        <Stat label="Overdue" value={`${l.overdueRate}%`} sub={`${l.overdue} books`} tone={l.overdueRate > 20 ? 'warning' : 'success'} />
        <Stat label="Never borrowed" value={l.neverBorrowed} sub="titles — consider displaying them" />
      </div>
      <div className="grid lg:grid-cols-3 gap-6">
        <Card title="Loans by month"><div className="space-y-2">{l.monthly.map((m) => <HBar key={m.month} label={new Date(`${m.month}-15`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' })} value={m.loans} max={maxM} suffix="" />)}</div></Card>
        <Card title="Most borrowed"><ol className="space-y-1.5 text-sm">{l.topTitles.map((t, i) => <li key={t.book?.id ?? i} className="flex justify-between gap-2"><span className="text-navy-800 truncate">{i + 1}. {t.book?.title ?? 'Removed title'}</span><span className="text-navy-500">{t.loans}</span></li>)}</ol></Card>
        <Card title="By category"><div className="space-y-2">{l.byCategory.map((c) => <HBar key={c.category} label={c.category} value={c.loans} max={l.byCategory[0]?.loans ?? 1} suffix="" />)}</div></Card>
      </div>
    </div>
  );
}

/* ------------------------------ Models and governance ------------------------------ */

function ModelsTab() {
  const { me, school, risks } = useScope();
  const settings = analyticsSettings(school);
  const canConfigure = CAN_CONFIGURE.includes(me.role);
  const visible = (Object.keys(MODELS) as ModelId[]).filter((id) => me.role === 'super_admin' || canConfigure || MODEL_ACCESS[id].includes(me.role));
  const reviews = school.riskReviews ?? [];
  return (
    <div className="space-y-6">
      <Card>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl text-sm text-navy-700 space-y-1">
            <p className="font-semibold text-navy-900 flex items-center gap-2"><Sparkles className="w-4 h-4" /> How predictive insights are used</p>
            <p>Each model estimates the chance of one outcome and shows the facts behind it. It only suggests who a staff member might talk to first. It never decides promotion, admission, discipline or fees, and students and parents never see a score.</p>
          </div>
          {canConfigure && (
            <label className="flex items-center gap-3 text-sm font-medium text-navy-800">
              <input type="checkbox" className="w-5 h-5" checked={settings.predictive} onChange={(e) => actions.setAnalyticsSettings({ predictive: e.target.checked }, me.name)} />
              Predictive insights on for this school
            </label>
          )}
        </div>
      </Card>

      {visible.map((id) => {
        const m = MODELS[id]; const met = m.metrics; const on = modelEnabled(school, id);
        return (
          <Card key={id} title={<span className="flex flex-wrap items-center gap-2">{m.name} <Pill tone="muted">{m.code}</Pill>{m.approved_for_use ? <Pill tone="success">Passed release checks</Pill> : <Pill tone="error">Not approved</Pill>}{isSimulated(m) && <Pill tone="warning">Simulated training data</Pill>}</span>}
            subtitle={`${m.question} · version ${m.version}`}
            action={canConfigure && settings.predictive && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={!settings.disabledModels.includes(id)} onChange={(e) => actions.setAnalyticsSettings({ disabledModels: e.target.checked ? settings.disabledModels.filter((x) => x !== id) : [...settings.disabledModels, id] }, me.name)} /> In use</label>}>
            <div className="grid lg:grid-cols-3 gap-6 text-sm">
              <div className="space-y-2">
                <p className="font-semibold text-navy-900">Is it better than a simple rule?</p>
                <p className="text-navy-700">If staff follow up the top {pct(met.caseload_share)} of students, the model finds <strong>{pct(met.recall_at_k)}</strong> of those who {id === 'early_warning' ? 'go on to fail' : id === 'dropout' ? 'do not return' : 'fall behind on fees'}, against {pct(met.baseline.recall_at_k)} with the rule "{met.baseline.rule}".</p>
                <p className="text-navy-600">High band: {pct(met.bands_on_test.high.precision)} of flagged students truly at risk. High and Watch together catch {pct(met.bands_on_test.watch_or_high.recall)} of cases.</p>
                <p className="text-xs text-navy-500">Measured on {m.test_year}, a year the model never saw. AUC {met.auc} (rule {met.baseline.auc}); a gradient-boosted alternative scored {met.gbm_auc}{met.gbm_auc - met.auc <= 0.02 ? ', not clearly better, so the explainable model is used' : ''}.</p>
              </div>
              <div className="space-y-2">
                <p className="font-semibold text-navy-900">Is it fair?</p>
                {m.fairness.map((f) => (
                  <div key={f.attribute}>
                    <p className="text-navy-700"><span className="capitalize">{f.attribute}</span>: {f.needs_review ? <span className="text-error-600 font-medium">needs review</span> : <span className="text-success-700 font-medium">no reliable gap</span>}</p>
                    <p className="text-xs text-navy-500">{Object.entries(f.groups).map(([g, r]) => `${g} ${pct(r.recall)} caught`).join(' · ')} (gap {Math.round(f.recall_gap * 100)} points)</p>
                  </div>
                ))}
                <p className="text-xs text-navy-500">Gender and grade are never inputs; they are used only for this check.</p>
              </div>
              <div className="space-y-2">
                <p className="font-semibold text-navy-900">What it looks at</p>
                <ul className="space-y-1">{[...m.features].sort((a, b) => Math.abs(b.coef) - Math.abs(a.coef)).map((f) => <li key={f.key} className="text-navy-700" title={f.description}>• {f.label}{risks.length > 0 && risks.every((r) => r.features[f.key] == null) && <span className="text-xs text-navy-400"> (not on record yet)</span>}</li>)}</ul>
                {m.excluded_features.length > 0 && <p className="text-xs text-navy-500">Left out because they overlapped with stronger signals: {m.excluded_features.map((x) => x.label).join(', ')}.</p>}
              </div>
            </div>
            <div className="mt-4 pt-4 border-t border-navy-100 flex flex-wrap gap-x-6 gap-y-1 text-xs text-navy-500">
              <span>Trained on: {m.data_source}</span><span>Algorithm: {m.algorithm}</span><span>Status here: {on ? 'in use' : 'off'}</span>
              {me.role !== 'super_admin' && <span>Reviews logged: {reviews.filter((r) => r.modelId === id).length}</span>}
            </div>
          </Card>
        );
      })}

      {canConfigure && (
        <Card title="Retraining on the school's own records" subtitle="After the first full term, export the feature table and send it to Innovexa with the term's outcomes. The models are retrained and must pass the same checks before they replace the current version.">
          <button type="button" className="btn-secondary" onClick={() => {
            const csv = featureTableCsv(risks);
            const [head, ...rows] = csv.split('\n').map((l) => l.split(','));
            downloadCsv(`${school.school.name.replace(/\W+/g, '_')}_student_features`, head, rows);
          }}><Download className="w-4 h-4" /> Export feature table ({risks.length} students)</button>
        </Card>
      )}
    </div>
  );
}
