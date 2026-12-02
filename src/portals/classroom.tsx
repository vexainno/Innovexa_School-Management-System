/**
 * Teacher home and learning materials, and the student's home, classes, subjects, results and
 * resources — all read from the one live school record, so a student, their guardian and their
 * teachers always see the same thing.
 */
import { useMemo, useState } from 'react';
import {
  BookOpen, CalendarCheck, CalendarDays, ClipboardCheck, ClipboardList, Clock, FileText, FolderOpen, GraduationCap,
  Link as LinkIcon, Trash2, Upload, Users, Wallet,
} from 'lucide-react';
import type { LearningMaterial, SchoolState } from '@/store/types';
import {
  actions, attendanceSummary, batchStage, BATCH_LABEL, blockTime, categoryFor, CATEGORY_LABEL, className, feeAccount, fmtDate,
  GRADEBOOK_LABEL, lessonBlocks, money, resultsPeriod, roster, schoolDays, staffName, studentAverage, studentById,
  studentIdForUser, subjectTotals, useSchool,
} from '@/store/store';
import { Card, Field, Header, Meter, Notice, Pill, Stat, Table, catTone } from '@/components/kit';
import { FileDrop, FileList } from '@/components/Attachments';
import { gradebookTone } from './common';
import { greeting, useMe, type PageProps } from './shared';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const todayISO = () => new Date().toISOString().slice(0, 10);

/** Today's lessons (or the next school day's, at weekends) with their real times. */
function nextLessons(s: SchoolState, match: (slot: SchoolState['timetable'][number]) => boolean) {
  const d = new Date();
  for (let i = 0; i < 7; i++) {
    const name = WEEKDAYS[d.getDay()];
    if ((s.schedule.days as string[]).includes(name)) {
      const blocks = lessonBlocks(s);
      const lessons = s.timetable.filter((x) => x.day === name && match(x)).sort((a, b) => a.period - b.period)
        .map((x) => ({ ...x, time: blocks[x.period - 1] ? blockTime(blocks[x.period - 1]) : `Period ${x.period}` }));
      return { label: i === 0 ? 'Today' : name, lessons };
    }
    d.setDate(d.getDate() + 1);
  }
  return { label: 'Today', lessons: [] };
}

const KIND_LABEL: Record<LearningMaterial['kind'], string> = {
  notes: 'Notes', worksheet: 'Worksheet', slides: 'Slides', past_paper: 'Past paper', video: 'Video', link: 'Link', other: 'Other',
};

/* ================================== TEACHER ================================== */

export function TeacherDashboard({ onNavigate }: PageProps) {
  const s = useSchool();
  const me = useMe();
  const mine = s.assignments.filter((a) => a.teacherId === me.id);
  const sections = [...new Map(mine.map((a) => [`${a.grade}${a.section}`, { grade: a.grade, section: a.section }])).values()].sort((a, b) => a.grade - b.grade || a.section.localeCompare(b.section));
  const students = sections.flatMap((x) => roster(s, x.grade, x.section));
  const myTasks = s.tasks.filter((t) => t.teacherId === me.id);
  const toMark = s.submissions.filter((x) => x.status === 'submitted' && myTasks.some((t) => t.id === x.taskId));
  const drafts = myTasks.filter((t) => t.status === 'draft');
  const open = myTasks.filter((t) => t.status === 'published' && t.closesAt > new Date().toISOString());
  const books = mine.map((a) => ({ a, g: s.gradebooks.find((g) => g.grade === a.grade && g.section === a.section && g.subject === a.subject) }));
  const booksDue = books.filter((x) => !x.g || x.g.status === 'draft' || x.g.status === 'returned');
  const day = nextLessons(s, (x) => x.teacherId === me.id);
  const today = todayISO();
  const rooms = [...new Set(s.timetable.filter((x) => x.teacherId === me.id).map((x) => x.room))].sort();
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title={greeting(me.name)} subtitle={`${sections.length} class sections · ${[...new Set(mine.map((a) => a.subject))].join(', ')}${rooms.length ? ` · ${rooms.join(', ')}` : ''}`} />
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="My classes" value={sections.length} sub={sections.map((x) => `${x.grade}${x.section}`).join(', ')} icon={<Users className="w-5 h-5" />} onClick={() => onNavigate('classes')} />
        <Stat label="Students" value={students.length} sub="across the sections you teach" icon={<GraduationCap className="w-5 h-5" />} onClick={() => onNavigate('student-lists')} />
        <Stat label="Work to mark" value={toMark.length} sub={`${open.length} open · ${drafts.length} draft${drafts.length === 1 ? '' : 's'}`} tone={toMark.length ? 'warning' : 'navy'} icon={<ClipboardCheck className="w-5 h-5" />} onClick={() => onNavigate('marking')} />
        <Stat label="Gradebooks to submit" value={booksDue.length} sub={`${resultsPeriod(s) ?? 'Current period'} · ${books.length - booksDue.length} of ${books.length} submitted`} tone={booksDue.length ? 'warning' : 'success'} icon={<ClipboardList className="w-5 h-5" />} onClick={() => onNavigate('gradebook')} />
      </div>
      <div className="grid xl:grid-cols-2 gap-6">
        <Card title={`${day.label}'s lessons`} subtitle="From the published timetable" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('timetable')}>Full timetable</button>}>
          {day.lessons.length ? (
            <ul className="divide-y divide-navy-100">
              {day.lessons.map((l, i) => <li key={i} className="py-2.5 flex items-center gap-4 text-sm"><span className="w-40 text-navy-500 shrink-0 whitespace-nowrap">{l.time}</span><span className="font-medium text-navy-900 flex-1">{l.subject} — {className(l.grade, l.section)}</span><span className="text-navy-500">{l.room}</span></li>)}
            </ul>
          ) : <p className="text-sm text-navy-500">No lessons on your timetable.</p>}
        </Card>
        <Card title="Attendance today" subtitle="The school's one register — what the Principal and parents see" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('attendance')}>Take or correct</button>}>
          <Table head={['Class', 'Present', 'Late', 'Absent', 'Taken by']}>
            {sections.map((x) => {
              const ids = roster(s, x.grade, x.section).map((k) => k.id);
              const a = attendanceSummary(ids, [today]);
              const reg = s.classRegisters?.find((r) => r.date === today && r.grade === x.grade && r.section === x.section);
              return <tr key={`${x.grade}${x.section}`}><td className="font-medium">{className(x.grade, x.section)}</td><td>{a.present}</td><td>{a.late}</td><td>{a.absent ? <Pill tone="warning">{a.absent}</Pill> : 0}</td><td className="text-xs text-navy-500">{reg ? staffName(s, reg.recordedBy) : 'School office'}</td></tr>;
            })}
          </Table>
        </Card>
        <Card title={`Gradebooks — ${resultsPeriod(s) ?? 'this period'}`} action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('gradebook')}>Open gradebooks</button>}>
          <Table head={['Class', 'Subject', 'Status']}>
            {books.map(({ a, g }) => <tr key={`${a.grade}${a.section}${a.subject}`}><td>{className(a.grade, a.section)}</td><td>{a.subject}</td><td><Pill tone={gradebookTone(g?.status ?? 'draft')}>{GRADEBOOK_LABEL[g?.status ?? 'draft']}</Pill>{g?.status === 'returned' && g.returnReason && <span className="block text-xs text-error-600 mt-1">{g.returnReason}</span>}</td></tr>)}
          </Table>
        </Card>
        <Card title="Assignments and online assessments" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('assignments')}>Manage</button>}>
          {myTasks.length ? (
            <Table head={['Title', 'Class', 'Status', 'Submitted']}>
              {[...myTasks].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 6).map((t) => {
                const subs = s.submissions.filter((x) => x.taskId === t.id && x.status !== 'in_progress').length;
                const n = roster(s, t.grade, t.section).length;
                return <tr key={t.id}><td className="font-medium">{t.title}<span className="block text-xs text-navy-500">{t.kind === 'quiz' ? 'Online assessment' : 'Assignment'} · closes {fmtDate(t.closesAt)}</span></td><td>{className(t.grade, t.section)}</td><td><Pill tone={t.status === 'draft' ? 'muted' : t.status === 'published' ? 'success' : 'navy'}>{t.status === 'draft' ? 'Draft' : t.status === 'published' ? 'Open' : 'Closed'}</Pill></td><td>{subs} / {n}</td></tr>;
              })}
            </Table>
          ) : <p className="text-sm text-navy-500">You have not created any assignments yet.</p>}
        </Card>
      </div>
    </div>
  );
}

export function TeacherMaterials() {
  const s = useSchool();
  const me = useMe();
  const mine = s.assignments.filter((a) => a.teacherId === me.id);
  const grades = [...new Set(mine.map((a) => a.grade))].sort((a, b) => a - b);
  const blank = { grade: grades[0] ?? 0, section: '', subject: '', title: '', description: '', kind: 'notes' as LearningMaterial['kind'], link: '', files: [] as LearningMaterial['files'] };
  const [form, setForm] = useState(blank);
  const [done, setDone] = useState('');
  const [filter, setFilter] = useState('all');
  const sectionsFor = (g: number) => [...new Set(mine.filter((a) => a.grade === g).map((a) => a.section))].sort();
  const subjectsFor = (g: number, sec: string) => mine.filter((a) => a.grade === g && a.section === sec).map((a) => a.subject);
  const section = form.section || sectionsFor(form.grade)[0] || '';
  const subject = subjectsFor(form.grade, section).includes(form.subject) ? form.subject : subjectsFor(form.grade, section)[0] ?? '';
  const valid = form.title.trim() && subject && (form.files.length || form.link.trim() || form.description.trim());
  const list = (s.materials ?? []).filter((m) => m.teacherId === me.id && (filter === 'all' || `${m.grade}${m.section}` === filter));
  const publish = () => {
    actions.publishMaterial({ teacherId: me.id, teacherName: me.name, grade: form.grade, section, subject, title: form.title.trim(), description: form.description.trim(), kind: form.kind, link: form.link.trim() || undefined, files: form.files });
    setDone(`"${form.title.trim()}" is now in Learning Resources for ${className(form.grade, section)}, and the students were notified.`);
    setForm({ ...blank, grade: form.grade, section, subject });
  };
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Learning Materials" subtitle="Share notes, worksheets, slides, past papers and links with a class you teach." />
      {done && <Notice tone="success">{done}</Notice>}
      <div className="grid xl:grid-cols-[420px_1fr] gap-6">
        <Card title="Share material">
          {mine.length ? (
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-3">
                <Field label="Grade"><select className="input" value={form.grade} onChange={(e) => setForm({ ...form, grade: Number(e.target.value), section: '', subject: '' })}>{grades.map((g) => <option key={g} value={g}>Grade {g}</option>)}</select></Field>
                <Field label="Section"><select className="input" value={section} onChange={(e) => setForm({ ...form, section: e.target.value, subject: '' })}>{sectionsFor(form.grade).map((x) => <option key={x} value={x}>Section {x}</option>)}</select></Field>
                <Field label="Subject"><select className="input" value={subject} onChange={(e) => setForm({ ...form, subject: e.target.value })}>{subjectsFor(form.grade, section).map((x) => <option key={x}>{x}</option>)}</select></Field>
              </div>
              <Field label="Title"><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Chapter 4 notes" /></Field>
              <Field label="Type"><select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as LearningMaterial['kind'] })}>{Object.entries(KIND_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
              <Field label="Description (optional)"><textarea className="input min-h-[70px]" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What should students do with it?" /></Field>
              <Field label="Link (optional)" hint="A video or website"><input className="input" value={form.link} onChange={(e) => setForm({ ...form, link: e.target.value })} placeholder="https://" /></Field>
              <FileList files={form.files} onRemove={(i) => setForm({ ...form, files: form.files.filter((_, j) => j !== i) })} />
              <FileDrop label="Attach files" onAdd={(f) => setForm({ ...form, files: [...form.files, ...f] })} />
              <button type="button" className="btn-primary w-full" disabled={!valid} onClick={publish}><Upload className="w-4 h-4" /> Share with {className(form.grade, section)}</button>
            </div>
          ) : <p className="text-sm text-navy-500">You have no classes assigned yet.</p>}
        </Card>
        <Card title={`Shared materials (${list.length})`} action={<select className="input py-1.5 text-sm" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter by class"><option value="all">All classes</option>{[...new Set(mine.map((a) => `${a.grade}${a.section}`))].map((k) => <option key={k} value={k}>Grade {k}</option>)}</select>}>
          {list.length ? (
            <div className="space-y-3">
              {list.map((m) => (
                <div key={m.id} className="rounded-xl border border-navy-100 p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div><p className="font-medium text-navy-900">{m.title}</p><p className="text-xs text-navy-500">{className(m.grade, m.section)} · {m.subject} · {KIND_LABEL[m.kind]} · shared {fmtDate(m.publishedAt)}</p></div>
                    <button type="button" className="p-1.5 rounded hover:bg-error-50 text-error-600" aria-label={`Remove ${m.title}`} onClick={() => actions.deleteMaterial(m.id)}><Trash2 className="w-4 h-4" /></button>
                  </div>
                  {m.description && <p className="text-sm text-navy-700 mt-2">{m.description}</p>}
                  {m.link && <a href={m.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-navy-700 hover:underline mt-2"><LinkIcon className="w-3.5 h-3.5" /> Open link</a>}
                  {m.files.length > 0 && <div className="mt-3"><FileList files={m.files} /></div>}
                </div>
              ))}
            </div>
          ) : <p className="text-sm text-navy-500">Nothing shared yet.</p>}
        </Card>
      </div>
    </div>
  );
}

/* ================================== STUDENT ================================== */

function useStudent() {
  const me = useMe();
  const s = useSchool();
  const st = studentById(s, studentIdForUser(me));
  return { me, s, st };
}

function NoStudent() {
  return <Notice>Your student record could not be found. Please contact the Registrar.</Notice>;
}

export function StudentDashboard({ onNavigate }: PageProps) {
  const { s, st } = useStudent();
  const days = useMemo(() => schoolDays(20), []);
  if (!st) return <NoStudent />;
  const att = attendanceSummary([st.id], days);
  const avg = studentAverage(s, st.id);
  const fee = feeAccount(s, st.id);
  const now = new Date().toISOString();
  const dueWork = s.tasks.filter((t) => t.status === 'published' && t.grade === st.grade && t.section === st.section && t.closesAt > now)
    .filter((t) => !s.submissions.some((x) => x.taskId === t.id && x.studentId === st.id && x.status !== 'in_progress'))
    .sort((a, b) => a.closesAt.localeCompare(b.closesAt));
  const day = nextLessons(s, (x) => x.grade === st.grade && x.section === st.section);
  const stage = batchStage(s, st.grade, st.section);
  const loans = s.loans.filter((l) => l.studentId === st.id && !l.returnedAt);
  const sponsor = s.staff.find((x) => x.sponsorOf === `${st.grade}${st.section}`);
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title={greeting(st.firstName)} subtitle={`${className(st.grade, st.section)} · Student ID ${st.studentNo}${sponsor ? ` · Class sponsor: ${sponsor.name}` : ''}`} />
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Attendance" value={`${att.rate}%`} sub={`last ${days.length} school days · ${att.absent} absent, ${att.late} late`} icon={<CalendarCheck className="w-5 h-5" />} onClick={() => onNavigate('attendance')} footer={<Meter value={att.rate} />} />
        <Stat label="Average" value={avg != null ? `${avg}%` : '—'} sub={avg != null ? `${CATEGORY_LABEL[categoryFor(avg, s.grading)]} · approved marks` : 'No approved marks yet'} tone={avg != null ? catTone(categoryFor(avg, s.grading)) : 'navy'} icon={<GraduationCap className="w-5 h-5" />} onClick={() => onNavigate('results')} />
        <Stat label="Work due" value={dueWork.length} sub={dueWork[0] ? `Next: ${dueWork[0].title}, ${fmtDate(dueWork[0].closesAt)}` : 'Nothing due right now'} tone={dueWork.length ? 'warning' : 'success'} icon={<ClipboardList className="w-5 h-5" />} onClick={() => onNavigate('assignments')} />
        <Stat label="School fees" value={fee.balance > 0 ? money(fee.balance, s.school.currency) : 'Paid'} sub={fee.balance > 0 ? 'outstanding — your guardian handles payment' : 'Nothing outstanding this year'} tone={fee.balance > 0 ? 'warning' : 'success'} icon={<Wallet className="w-5 h-5" />} />
      </div>
      <div className="grid xl:grid-cols-2 gap-6">
        <Card title={`${day.label}'s lessons`} action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('timetable')}>Full timetable</button>}>
          {day.lessons.length ? (
            <ul className="divide-y divide-navy-100">{day.lessons.map((l, i) => <li key={i} className="py-2.5 flex items-center gap-4 text-sm"><span className="w-40 text-navy-500 shrink-0 whitespace-nowrap">{l.time}</span><span className="font-medium text-navy-900 flex-1">{l.subject}</span><span className="text-navy-500">{l.teacherId ? staffName(s, l.teacherId) : ''} · {l.room}</span></li>)}</ul>
          ) : <p className="text-sm text-navy-500">No lessons scheduled.</p>}
        </Card>
        <Card title="Coming up">
          <ul className="space-y-3 text-sm">
            {dueWork.slice(0, 4).map((t) => <li key={t.id} className="flex gap-3"><Clock className="w-4 h-4 text-warning-600 mt-0.5 shrink-0" /><span><button type="button" className="font-medium text-navy-900 hover:underline text-left" onClick={() => onNavigate(t.kind === 'quiz' ? 'online-assessments' : 'assignments')}>{t.title}</button><span className="block text-xs text-navy-500">{t.subject} · {t.kind === 'quiz' ? 'online assessment' : 'assignment'} · closes {fmtDate(t.closesAt)}</span></span></li>)}
            {loans.map((l) => { const b = s.books.find((x) => x.id === l.bookId); const late = l.dueAt.slice(0, 10) < todayISO(); return <li key={l.id} className="flex gap-3"><BookOpen className={`w-4 h-4 mt-0.5 shrink-0 ${late ? 'text-error-600' : 'text-navy-500'}`} /><span><span className="font-medium text-navy-900">{b?.title ?? 'Library book'}</span><span className={`block text-xs ${late ? 'text-error-600' : 'text-navy-500'}`}>{late ? 'Overdue since' : 'Due back'} {fmtDate(l.dueAt)}</span></span></li>; })}
            <li className="flex gap-3"><FileText className="w-4 h-4 text-navy-500 mt-0.5 shrink-0" /><span><button type="button" className="font-medium text-navy-900 hover:underline text-left" onClick={() => onNavigate('report-cards')}>Report card</button><span className="block text-xs text-navy-500">{stage === 'released' ? 'Released — open to view' : `${resultsPeriod(s) ?? ''} · ${BATCH_LABEL[stage]}`}</span></span></li>
            {!dueWork.length && !loans.length && <li className="text-navy-500">No deadlines in the coming days.</li>}
          </ul>
        </Card>
      </div>
    </div>
  );
}

export function StudentClasses({ onNavigate }: PageProps) {
  const { s, st } = useStudent();
  if (!st) return <NoStudent />;
  const classmates = roster(s, st.grade, st.section);
  const subjects = s.assignments.filter((a) => a.grade === st.grade && a.section === st.section);
  const sponsor = s.staff.find((x) => x.sponsorOf === `${st.grade}${st.section}`);
  const rooms = [...new Set(s.timetable.filter((x) => x.grade === st.grade && x.section === st.section).map((x) => x.room))];
  const homeRoom = rooms.sort((a, b) => s.timetable.filter((x) => x.room === b && x.grade === st.grade && x.section === st.section).length - s.timetable.filter((x) => x.room === a && x.grade === st.grade && x.section === st.section).length)[0];
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="My Class" subtitle={`${s.school.academicYear} academic year`} />
      <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <Stat label="Class" value={className(st.grade, st.section)} icon={<Users className="w-5 h-5" />} />
        <Stat label="Students in my class" value={classmates.length} />
        <Stat label="Class sponsor" value={<span className="text-base">{sponsor?.name ?? 'Not assigned'}</span>} />
        <Stat label="Home room" value={homeRoom ?? '—'} sub={s.schedule.status === 'published' ? `Timetable published${s.schedule.effectiveFrom ? `, in effect from ${fmtDate(s.schedule.effectiveFrom)}` : ''}` : 'Timetable being prepared'} onClick={() => onNavigate('timetable')} />
      </div>
      <Card title="My subjects and teachers" action={<button type="button" className="text-sm text-navy-600 hover:underline" onClick={() => onNavigate('subjects')}>Subject details</button>}>
        <Table head={['Subject', 'Teacher', 'Lessons a week']}>
          {subjects.map((a) => <tr key={a.subject}><td className="font-medium">{a.subject}</td><td>{a.teacherId ? staffName(s, a.teacherId) : 'To be assigned'}</td><td>{s.timetable.filter((x) => x.grade === st.grade && x.section === st.section && x.subject === a.subject).length}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

export function StudentSubjects({ onNavigate }: PageProps) {
  const { s, st } = useStudent();
  const [open, setOpen] = useState<string | null>(null);
  if (!st) return <NoStudent />;
  const subjects = s.assignments.filter((a) => a.grade === st.grade && a.section === st.section);
  const approved = new Map(subjectTotals(s, st.id).map((x) => [x.subject, x.total]));
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="My Subjects" subtitle={`${className(st.grade, st.section)} · ${subjects.length} subjects`} />
      <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">
        {subjects.map((a) => {
          const tasks = s.tasks.filter((t) => t.status !== 'draft' && t.grade === st.grade && t.section === st.section && t.subject === a.subject);
          const mats = (s.materials ?? []).filter((m) => m.grade === st.grade && m.section === st.section && m.subject === a.subject);
          const mark = approved.get(a.subject);
          return (
            <button key={a.subject} type="button" onClick={() => setOpen(open === a.subject ? null : a.subject)} className={`card p-5 text-left hover:border-navy-300 ${open === a.subject ? 'ring-2 ring-navy-300' : ''}`}>
              <div className="flex items-start justify-between gap-2"><h3 className="font-semibold text-navy-900">{a.subject}</h3>{mark != null && <Pill tone={catTone(categoryFor(mark, s.grading))}>{mark}%</Pill>}</div>
              <p className="text-sm text-navy-600 mt-1">{a.teacherId ? staffName(s, a.teacherId) : 'Teacher to be assigned'}</p>
              <p className="text-xs text-navy-500 mt-3">{tasks.length} assignment{tasks.length === 1 ? '' : 's'} · {mats.length} resource{mats.length === 1 ? '' : 's'}{mark == null ? ' · no approved mark yet' : ''}</p>
            </button>
          );
        })}
      </div>
      {open && (() => {
        const tasks = s.tasks.filter((t) => t.status !== 'draft' && t.grade === st.grade && t.section === st.section && t.subject === open);
        const mats = (s.materials ?? []).filter((m) => m.grade === st.grade && m.section === st.section && m.subject === open);
        return (
          <Card title={open} subtitle={staffName(s, subjects.find((a) => a.subject === open)?.teacherId ?? '')}>
            <div className="grid lg:grid-cols-2 gap-6">
              <div>
                <p className="label">Assignments and assessments</p>
                {tasks.length ? <ul className="space-y-2 text-sm">{tasks.map((t) => { const sub = s.submissions.find((x) => x.taskId === t.id && x.studentId === st.id); return <li key={t.id} className="flex justify-between gap-2"><button type="button" className="text-left hover:underline" onClick={() => onNavigate(t.kind === 'quiz' ? 'online-assessments' : 'assignments')}>{t.title}</button><span className="text-xs text-navy-500 whitespace-nowrap">{sub?.status === 'graded' && t.resultsReleased ? `${sub.score ?? sub.autoScore}/${t.maxMarks}` : sub && sub.status !== 'in_progress' ? 'Submitted' : `Due ${fmtDate(t.closesAt)}`}</span></li>; })}</ul> : <p className="text-sm text-navy-500">None yet.</p>}
              </div>
              <div>
                <p className="label">Resources</p>
                {mats.length ? <ul className="space-y-2 text-sm">{mats.map((m) => <li key={m.id}><button type="button" className="hover:underline text-left" onClick={() => onNavigate('resources')}>{m.title}</button><span className="block text-xs text-navy-500">{KIND_LABEL[m.kind]} · {fmtDate(m.publishedAt)}</span></li>)}</ul> : <p className="text-sm text-navy-500">None yet.</p>}
              </div>
            </div>
          </Card>
        );
      })()}
    </div>
  );
}

export function StudentResults({ onNavigate }: PageProps) {
  const { s, st } = useStudent();
  if (!st) return <NoStudent />;
  const rows = subjectTotals(s, st.id);
  const subjects = s.assignments.filter((a) => a.grade === st.grade && a.section === st.section);
  const avg = studentAverage(s, st.id);
  const stage = batchStage(s, st.grade, st.section);
  const graded = s.tasks.filter((t) => t.grade === st.grade && t.section === st.section && t.resultsReleased)
    .map((t) => ({ t, sub: s.submissions.find((x) => x.taskId === t.id && x.studentId === st.id) }))
    .filter((x) => x.sub && x.sub.status === 'graded');
  const comps = s.grading.components;
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="My Results" subtitle={`${resultsPeriod(s) ?? s.school.academicYear} · marks approved by the Principal`} />
      <div className="grid sm:grid-cols-3 gap-4">
        <Stat label="Average" value={avg != null ? `${avg}%` : '—'} sub={avg != null ? CATEGORY_LABEL[categoryFor(avg, s.grading)] : 'No approved marks yet'} tone={avg != null ? catTone(categoryFor(avg, s.grading)) : 'navy'} />
        <Stat label="Subjects approved" value={`${rows.length} / ${subjects.length}`} sub={rows.length < subjects.length ? 'The rest are still with your teachers or the Principal' : 'All subjects approved'} />
        <Stat label="Report card" value={stage === 'released' ? 'Released' : 'Not yet'} sub={BATCH_LABEL[stage]} tone={stage === 'released' ? 'success' : 'navy'} onClick={() => onNavigate('report-cards')} />
      </div>
      <Card title="Subject marks">
        <Table head={['Subject', 'Teacher', ...comps.map((c) => `${c.name} (${c.weight}%)`), 'Total']} empty="No approved marks yet.">
          {subjects.map((a) => {
            const r = rows.find((x) => x.subject === a.subject);
            return <tr key={a.subject}><td className="font-medium">{a.subject}</td><td className="text-sm">{a.teacherId ? staffName(s, a.teacherId) : '—'}</td>{comps.map((c) => <td key={c.key}>{r?.marks?.[c.key as keyof typeof r.marks] ?? '—'}</td>)}<td>{r?.total != null ? <Pill tone={catTone(categoryFor(r.total, s.grading))}>{r.total}</Pill> : <span className="text-xs text-navy-500">Not yet approved</span>}</td></tr>;
          })}
        </Table>
      </Card>
      <Card title="Assignments and online assessments" subtitle="Marks your teachers have released">
        <Table head={['Title', 'Subject', 'Mark', 'Feedback']} empty="No marks released yet.">
          {graded.map(({ t, sub }) => <tr key={t.id}><td className="font-medium">{t.title}</td><td>{t.subject}</td><td>{sub!.score ?? sub!.autoScore} / {t.maxMarks}</td><td className="text-sm text-navy-600">{sub!.feedback ?? '—'}</td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

export function StudentResources() {
  const { s, st } = useStudent();
  const [subject, setSubject] = useState('all');
  if (!st) return <NoStudent />;
  const mats = (s.materials ?? []).filter((m) => m.grade === st.grade && m.section === st.section);
  const subjects = [...new Set(mats.map((m) => m.subject))].sort();
  const list = mats.filter((m) => subject === 'all' || m.subject === subject);
  return (
    <div className="space-y-6 animate-fade-in">
      <Header title="Learning Resources" subtitle={`Shared by your teachers with ${className(st.grade, st.section)}`} action={subjects.length > 0 && <select className="input py-2 text-sm" value={subject} onChange={(e) => setSubject(e.target.value)} aria-label="Subject"><option value="all">All subjects</option>{subjects.map((x) => <option key={x}>{x}</option>)}</select>} />
      {list.length ? (
        <div className="grid lg:grid-cols-2 gap-4">
          {list.map((m) => (
            <Card key={m.id}>
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-lg bg-navy-50 flex items-center justify-center shrink-0">{m.kind === 'video' || m.kind === 'link' ? <LinkIcon className="w-5 h-5 text-navy-600" /> : <FolderOpen className="w-5 h-5 text-navy-600" />}</span>
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-navy-900">{m.title}</p>
                  <p className="text-xs text-navy-500">{m.subject} · {KIND_LABEL[m.kind]} · {m.teacherName} · {fmtDate(m.publishedAt)}</p>
                  {m.description && <p className="text-sm text-navy-700 mt-2">{m.description}</p>}
                  {m.link && <a href={m.link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm font-medium text-navy-700 hover:underline mt-2"><LinkIcon className="w-3.5 h-3.5" /> Open link</a>}
                  {m.files.length > 0 && <div className="mt-3"><FileList files={m.files} /></div>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card><div className="text-center py-10"><CalendarDays className="w-10 h-10 text-navy-300 mx-auto mb-3" /><p className="text-sm text-navy-500">Your teachers have not shared any resources yet.</p></div></Card>
      )}
    </div>
  );
}
