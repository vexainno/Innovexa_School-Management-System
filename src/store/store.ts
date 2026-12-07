import { useSyncExternalStore } from 'react';
import type { Role, User } from '@/types';
import { buildEmptySchool, roomFor, STORAGE_VERSION, teacherTotal, todayISO } from './defaults';
import type {
  AnalyticsSettings, CashDeposit, ClassRegister, Reconciliation, CounselingAppointment, CounselingSlot, CounselingSummary, Delegation, LearningMaterial, Payment, RiskReview, Question, Submission, Task,
  Account, DayBlock, MobileMoneyWallet, WeekDay,
  Announcement, AppNotification, Audience, BatchStatus, Book, Expense, Gradebook, GradingConfig, Incident,
  MarkRow, ReportTemplate, SchoolState, SchoolStudent, StaffAttendance, Substitution,
} from './types';

/** The school's name for a new deployment (set VITE_SCHOOL_NAME at build time). */
const SCHOOL_NAME = (import.meta.env.VITE_SCHOOL_NAME as string | undefined) || 'Your School';
const KEY = 'innosysedu.school';
const initial = () => buildEmptySchool(SCHOOL_NAME);

/**
 * Builds before this one kept demonstration schools, sessions and test data under other keys.
 * On first load of this build every one of them is removed, so everyone is signed out and the
 * school starts empty. Runs once per browser (and again whenever STORAGE_VERSION changes).
 */
function clearOlderBuilds() {
  const marker = 'innosysedu.storage';
  if (localStorage.getItem(marker) === String(STORAGE_VERSION)) return;
  for (const k of Object.keys(localStorage)) if (k.startsWith('innosysedu.')) localStorage.removeItem(k);
  for (const k of Object.keys(sessionStorage)) if (k.startsWith('innosysedu.')) sessionStorage.removeItem(k);
  localStorage.setItem(marker, String(STORAGE_VERSION));
}

function load(): SchoolState {
  try {
    clearOlderBuilds();
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as SchoolState;
      if (parsed.version === STORAGE_VERSION) return parsed;
    }
  } catch {
    /* storage unavailable: start empty in memory */
  }
  return initial();
}

let state: SchoolState = typeof window === 'undefined' ? initial() : load();
const listeners = new Set<() => void>();

/** Original files uploaded in this browser session (not persisted: files never go to localStorage). */
export const uploadedFiles = new Map<string, File>();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* storage full / private mode: keep working in memory */
  }
}

function update(recipe: (draft: SchoolState) => void) {
  const draft = structuredClone(state);
  recipe(draft);
  state = draft;
  persist();
  listeners.forEach((l) => l());
}

export function resetSchoolData() {
  state = initial();
  persist();
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === KEY) {
      state = load();
      listeners.forEach((l) => l());
    }
  });
}

export function useSchool(): SchoolState {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => state,
  );
}
export const getSchool = () => state;

/* ------------------------------ helpers ------------------------------ */

let counter = 0;
const activationCode = () => String(Math.floor(100000 + Math.random() * 900000));

export interface ImportRow {
  firstName: string; lastName: string; gender: 'M' | 'F'; dob: string; grade: number; section: string;
  studentEmail: string; parentName: string; parentEmail: string; parentPhone: string; relationship: string;
  address: string; existingStudentNo: string; yearEntered: number | null;
}
const uid = (p: string) => `${p}-${Date.now().toString(36)}-${(counter++).toString(36)}`;
const now = () => new Date().toISOString();

export const sectionKey = (grade: number, section: string) => `${grade}${section}`;
export const className = (grade: number, section?: string) => (section ? `Grade ${grade}${section}` : `Grade ${grade}`);

export const money = (n: number, currency = 'USD') =>
  `${currency === 'USD' ? 'US$' : currency + ' '}${n.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

export const fmtDate = (iso?: string) => {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
};

export function allSections(s: SchoolState) {
  const map = new Map<string, { grade: number; section: string }>();
  for (const c of s.school.classes ?? []) for (const sec of c.sections) map.set(sectionKey(c.grade, sec), { grade: c.grade, section: sec });
  for (const st of s.students) map.set(sectionKey(st.grade, st.section), { grade: st.grade, section: st.section });
  return [...map.values()].sort((a, b) => a.grade - b.grade || a.section.localeCompare(b.section));
}
export const gradesOf = (s: SchoolState) => [...new Set(allSections(s).map((x) => x.grade))];
export const sectionsOf = (s: SchoolState, grade: number) => allSections(s).filter((x) => x.grade === grade).map((x) => x.section);

export const activeStudents = (s: SchoolState) => s.students.filter((x) => x.status === 'active');
export const roster = (s: SchoolState, grade: number, section?: string) =>
  activeStudents(s).filter((x) => x.grade === grade && (!section || x.section === section)).sort((a, b) => a.lastName.localeCompare(b.lastName));

export const staffName = (s: SchoolState, id: string) => s.staff.find((x) => x.id === id)?.name ?? 'Unassigned';
export const studentById = (s: SchoolState, id: string) => s.students.find((x) => x.id === id);
export const teachers = (s: SchoolState) => s.staff.filter((x) => x.role === 'teacher');

/* ------------------------------ academics ------------------------------ */

export function letterFor(avg: number, g: GradingConfig) {
  return g.boundaries.find((b) => avg >= b.min && avg <= b.max + 0.999) ?? g.boundaries[g.boundaries.length - 1];
}

export type Category = 'at_risk' | 'moderate' | 'good';
export function categoryFor(avg: number, g: GradingConfig): Category {
  if (avg < g.atRiskBelow) return 'at_risk';
  if (avg < g.goodFrom) return 'moderate';
  return 'good';
}
export const CATEGORY_LABEL: Record<Category, string> = { at_risk: 'At-risk', moderate: 'Moderate', good: 'Good / Excellent' };

/**
 * Subject totals for a student. By default only gradebooks the Principal has approved count, so
 * every leadership figure uses the same, approved marks. `includeSubmitted` also counts gradebooks
 * still awaiting approval (never drafts) — for signals such as early warning, not for published figures.
 */
export function subjectTotals(s: SchoolState, studentId: string, opts: { includeSubmitted?: boolean } = {}) {
  const st = studentById(s, studentId);
  if (!st) return [] as { subject: string; total: number | null; marks: MarkRow; teacherId: string; status: Gradebook['status'] }[];
  return s.gradebooks
    .filter((g) => g.grade === st.grade && g.section === st.section && (opts.includeSubmitted ? g.status === 'approved' || g.status === 'submitted' : g.status === 'approved'))
    .map((g) => ({ subject: g.subject, total: g.marks[studentId]?.total ?? null, marks: g.marks[studentId], teacherId: g.teacherId, status: g.status }));
}

export function studentAverage(s: SchoolState, studentId: string, opts: { includeSubmitted?: boolean } = {}): number | null {
  const rows = subjectTotals(s, studentId, opts).filter((x) => x.total != null);
  if (!rows.length) return null;
  if (s.grading.averageMethod === 'weighted') {
    const w = rows.reduce((a, r) => a + (s.grading.subjectWeights[r.subject] ?? 1), 0);
    return Math.round((rows.reduce((a, r) => a + (r.total ?? 0) * (s.grading.subjectWeights[r.subject] ?? 1), 0) / w) * 10) / 10;
  }
  return Math.round((rows.reduce((a, r) => a + (r.total ?? 0), 0) / rows.length) * 10) / 10;
}

export type MarksState = 'approved' | 'partly_approved' | 'awaiting_approval' | 'not_submitted';
export const MARKS_STATE_LABEL: Record<MarksState, string> = {
  approved: 'All subjects approved',
  partly_approved: 'Some subjects approved',
  awaiting_approval: 'Awaiting Principal approval',
  not_submitted: 'Gradebooks not yet submitted',
};

/** How far a class section's marks have got: approved, awaiting the Principal, or not submitted by teachers. */
export function sectionMarksState(s: SchoolState, grade: number, section: string) {
  const subjects = s.assignments.filter((a) => a.grade === grade && a.section === section).map((a) => a.subject);
  const books = s.gradebooks.filter((g) => g.grade === grade && g.section === section);
  const status = (subj: string) => books.find((g) => g.subject === subj)?.status ?? 'draft';
  const approved = subjects.filter((x) => status(x) === 'approved').length;
  const submitted = subjects.filter((x) => status(x) === 'submitted').length;
  const outstanding = subjects.length - approved - submitted;
  const state: MarksState = approved && approved === subjects.length ? 'approved' : approved ? 'partly_approved' : submitted ? 'awaiting_approval' : 'not_submitted';
  return { state, subjects: subjects.length, approved, submitted, outstanding };
}

export function schoolPerformance(s: SchoolState) {
  const all = activeStudents(s).map((st) => ({ st, avg: studentAverage(s, st.id) }));
  const avgs = all.filter((x): x is { st: SchoolStudent; avg: number } => x.avg != null);
  const missing = all.filter((x) => x.avg == null).map((x) => ({ st: x.st, marks: sectionMarksState(s, x.st.grade, x.st.section) }));
  const overall = avgs.length ? Math.round((avgs.reduce((a, b) => a + b.avg, 0) / avgs.length) * 10) / 10 : 0;
  const byGrade = gradesOf(s).map((grade) => {
    const rows = avgs.filter((x) => x.st.grade === grade);
    const count = (c: Category) => rows.filter((x) => categoryFor(x.avg, s.grading) === c).length;
    return {
      grade, at_risk: count('at_risk'), moderate: count('moderate'), good: count('good'),
      noMarks: missing.filter((x) => x.st.grade === grade).length,
      students: all.filter((x) => x.st.grade === grade).length,
      avg: rows.length ? Math.round((rows.reduce((a, b) => a + b.avg, 0) / rows.length) * 10) / 10 : 0,
    };
  });
  return {
    overall, category: categoryFor(overall, s.grading), byGrade, rows: avgs, missing,
    coverage: { students: all.length, withMarks: avgs.length, awaiting: missing.filter((x) => x.marks.state === 'awaiting_approval').length, notSubmitted: missing.filter((x) => x.marks.state === 'not_submitted').length },
  };
}

export function batchStage(s: SchoolState, grade: number, section: string): BatchStatus {
  const b = s.batches.find((x) => x.key === sectionKey(grade, section));
  if (b) return b.status;
  const gbs = s.gradebooks.filter((g) => g.grade === grade && g.section === section);
  return gbs.length && gbs.every((g) => g.status === 'approved') ? 'awaiting_processing' : 'not_ready';
}

export const BATCH_LABEL: Record<BatchStatus, string> = {
  not_ready: 'Gradebooks outstanding',
  awaiting_processing: 'Awaiting processing',
  in_progress: 'Gradesheets in progress',
  submitted: 'Awaiting Principal review',
  returned: 'Returned for correction',
  authorized: 'Authorized for release',
  released: 'Released',
};

export const GRADEBOOK_LABEL: Record<Gradebook['status'], string> = {
  draft: 'Draft (not submitted)',
  submitted: 'Awaiting Principal approval',
  approved: 'Approved by Principal',
  returned: 'Returned for correction',
};

export function validateSection(s: SchoolState, grade: number, section: string) {
  const gbs = s.gradebooks.filter((g) => g.grade === grade && g.section === section);
  const official = s.students.filter((x) => x.grade === grade && x.section === section);
  const officialIds = new Set(official.map((x) => x.id));
  const missing: { studentId: string; subject: string; field: string }[] = [];
  const notEnrolled = new Set<string>();
  const unknown = new Set<string>();
  const ids = new Set<string>();
  for (const g of gbs) {
    for (const [sid, m] of Object.entries(g.marks)) {
      ids.add(sid);
      if (!officialIds.has(sid)) unknown.add(sid);
      const st = official.find((x) => x.id === sid);
      if (st && st.status !== 'active') notEnrolled.add(sid);
      (['classwork', 'quizzes', 'midterm', 'final'] as const).forEach((f) => {
        if (st?.status === 'active' && m[f] == null) missing.push({ studentId: sid, subject: g.subject, field: f });
      });
    }
  }
  const invalid = gbs.flatMap((g) => Object.entries(g.marks).filter(([, m]) => [m.classwork, m.quizzes, m.midterm, m.final].some((v) => v != null && (v < 0 || v > 100))).map(([sid]) => ({ studentId: sid, subject: g.subject })));
  const activeIds = official.filter((x) => x.status === 'active').map((x) => x.id);
  const unmatched = activeIds.filter((id) => !ids.has(id));
  return { identified: ids.size, matched: [...ids].filter((i) => officialIds.has(i)).length, duplicates: 0, missing, notEnrolled: [...notEnrolled], unknown: [...unknown], invalid, unmatched, subjects: gbs.length };
}

/* ------------------------------ attendance ------------------------------ */

export type AttStatus = 'present' | 'absent' | 'late' | 'excused';
/** The period the school is in today: the one set by the Academic Officer, else the marking period containing today. */
export function periodNow(s: SchoolState, today = todayISO()): string | null {
  if (s.school.currentPeriod) return s.school.currentPeriod;
  const p = s.years.find((y) => y.status === 'current')?.periods.find((x) => x.kind !== 'semester' && x.start <= today && x.end >= today);
  return p?.name ?? null;
}

/** The period results are being processed for: the one set by the Academic Officer, else the last period that ended. */
export function resultsPeriod(s: SchoolState, today = todayISO()): string | null {
  if (s.school.resultsPeriod) return s.school.resultsPeriod;
  const ended = (s.years.find((y) => y.status === 'current')?.periods ?? []).filter((x) => x.kind !== 'semester' && x.end < today).sort((a, b) => b.end.localeCompare(a.end));
  return ended[0]?.name ?? periodNow(s, today);
}

/** What the class register says for a student on a day, or null when no register was taken. */
export function studentAttendance(studentId: string, date: string): AttStatus | null {
  const reg = state.classRegisters?.find((r) => r.date === date && r.marks[studentId]);
  return reg ? reg.marks[studentId] : null;
}
export function schoolDays(n: number, from = todayISO()): string[] {
  const out: string[] = [];
  const d = new Date(`${from}T12:00:00`);
  while (out.length < n) {
    const wd = d.getDay();
    if (wd !== 0 && wd !== 6) out.push(d.toISOString().slice(0, 10));
    d.setDate(d.getDate() - 1);
  }
  return out;
}
export const lastSchoolDay = () => schoolDays(1)[0];
/** Attendance over recorded days only: days without a register count as "not recorded", never as absent. */
export function attendanceSummary(ids: string[], dates: string[]) {
  const c = { present: 0, absent: 0, late: 0, excused: 0, notRecorded: 0 };
  for (const id of ids) for (const d of dates) { const m = studentAttendance(id, d); if (m) c[m]++; else c.notRecorded++; }
  const recorded = c.present + c.absent + c.late + c.excused;
  return { ...c, recorded, rate: recorded ? Math.round(((c.present + c.late) / recorded) * 1000) / 10 : 0 };
}

/* ------------------------------ finance ------------------------------ */

export function feeAccount(s: SchoolState, studentId: string) {
  const st = studentById(s, studentId);
  const structure = s.feeStructures.find((f) => st && st.grade >= f.gradeFrom && st.grade <= f.gradeTo);
  const charged = structure ? structure.items.reduce((a, b) => a + b.amount, 0) : 0;
  const concessions = s.concessions.filter((c) => c.studentId === studentId).reduce((a, b) => a + b.amount, 0);
  const payments = s.payments.filter((p) => p.studentId === studentId);
  const paid = payments.reduce((a, b) => a + b.amount, 0);
  const balance = Math.max(0, charged - concessions - paid);
  const status: 'paid' | 'partial' | 'unpaid' = balance <= 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid';
  const nextDue = structure?.instalments.find((i) => i.due >= todayISO())?.due ?? structure?.dueDate;
  const net = charged - concessions;
  const missed = structure?.instalments.filter((i) => i.due < todayISO()).find((i) => {
    const cumulative = (structure.instalments.filter((x) => x.due <= i.due).reduce((p, x) => p + x.percent, 0) / 100) * net;
    return paid < cumulative - 0.5;
  });
  const overdueSince = balance > 0 ? missed?.due : undefined;
  return { charged, concessions, paid, balance, status, payments, structure, nextDue, overdueSince };
}

/** Which statement a payment appears on: card and mobile money go through providers; cash and bank slips land in the bank. */
export const channelOf = (method: Payment['method']): Reconciliation['channel'] =>
  method.startsWith('Card') ? 'Card' : method.startsWith('Mobile money') ? 'Mobile money' : method === 'Bank deposit' ? 'Bank deposit' : 'Cash deposits';

/** Recorded receipts for a channel and month (cash counts when it is deposited, not when it is received). */
export function recordedFor(s: SchoolState, channel: Reconciliation['channel'], month: string) {
  if (channel === 'Cash deposits') return (s.cashDeposits ?? []).filter((d) => d.date.startsWith(month)).reduce((a, d) => a + d.amount, 0);
  return s.payments.filter((p) => channelOf(p.method) === channel && p.date.startsWith(month)).reduce((a, p) => a + p.amount, 0);
}

export function financeSummary(s: SchoolState) {
  const income = s.payments.reduce((a, b) => a + b.amount, 0);
  const paidExp = s.expenses.filter((e) => e.status === 'paid');
  const expenses = paidExp.reduce((a, b) => a + b.amount, 0);
  const cashReceipts = s.payments.filter((p) => p.method === 'Cash').reduce((a, b) => a + b.amount, 0);
  const deposited = (s.cashDeposits ?? []).reduce((a, d) => a + d.amount, 0);
  const opening = 18500;
  // Cash still in the Finance Office: cash received minus what has been recorded as deposited.
  const cashOnHand = Math.max(0, cashReceipts - deposited);
  const bank = opening + (income - cashReceipts) + deposited - expenses;
  const payables = s.expenses.filter((e) => e.status === 'pending');
  const receivables = activeStudents(s).reduce((a, st) => a + feeAccount(s, st.id).balance, 0);
  const months = [3, 2, 1, 0].map((k) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - k); return d.toISOString().slice(0, 7); });
  const monthly = months.map((m) => ({
    month: m,
    revenue: s.payments.filter((p) => p.date.startsWith(m)).reduce((a, b) => a + b.amount, 0),
    expenses: s.expenses.filter((e) => e.date.startsWith(m) && e.status === 'paid').reduce((a, b) => a + b.amount, 0),
  }));
  const thisMonth = todayISO().slice(0, 7);
  return {
    income, expenses, net: income - expenses, cashOnHand, bank, cash: cashOnHand + bank, deposited, cashReceipts,
    payables, payablesTotal: payables.reduce((a, b) => a + b.amount, 0), receivables, monthly,
    collectedThisMonth: s.payments.filter((p) => p.date.startsWith(thisMonth)).reduce((a, b) => a + b.amount, 0),
  };
}

/* ------------------------------ notifications ------------------------------ */

export function notificationsFor(s: SchoolState, user: User): AppNotification[] {
  const muted = new Set(s.userPrefs?.[user.id]?.muted ?? []);
  return notificationsForAll(s, user).filter((n) => !n.link || !muted.has(n.link.split(':')[0]));
}

/** Active delegation of approvals to this staff member today, if any. */
export function activeDelegation(s: SchoolState, staffId: string, scope?: Delegation['scope'][number], today = todayISO()) {
  return (s.delegations ?? []).find((x) => x.toStaffId === staffId && !x.revokedAt && x.from <= today && x.until >= today && (!scope || x.scope.includes(scope)));
}

function notificationsForAll(s: SchoolState, user: User): AppNotification[] {
  const linked = user.role === 'parent' ? user.linkedStudentIds ?? [] : user.role === 'student' ? [studentIdForUser(user)] : [];
  return s.notifications
    .filter((n) => {
      if (n.toUserIds?.includes(user.id)) return true;
      if (n.toRoles?.includes(user.role)) return true;
      if (n.toStudentIds && (user.role === 'student' || (user.role === 'parent' && !n.studentOnly))) return n.toStudentIds.some((id) => linked.includes(id));
      return false;
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export const studentIdForUser = (user: User) => user.linkedStudentIds?.[0] ?? '';

/** The school day: lesson blocks are numbered 1..n and timetable slots refer to that number. */
export const lessonBlocks = (s: SchoolState) => s.schedule.blocks.filter((b) => b.kind === 'lesson');
export const fmtTime = (t: string) => {
  const [h, m] = t.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const blockTime = (b: DayBlock) => `${fmtTime(b.start)}–${fmtTime(b.end)}`;

function notify(d: SchoolState, n: Omit<AppNotification, 'id' | 'createdAt' | 'readBy'>) {
  d.notifications.unshift({ ...n, id: uid('n'), createdAt: now(), readBy: [] });
}

const AUDIENCE_ROLES: Record<Audience, Role[]> = {
  all: ['principal', 'vice_principal', 'dean', 'registrar', 'academic_officer', 'teacher', 'counselor', 'finance', 'librarian', 'student', 'parent'],
  teachers: ['teacher'],
  parents: ['parent'],
  students: ['student'],
  admin_staff: ['vice_principal', 'dean', 'registrar', 'academic_officer', 'counselor', 'finance', 'librarian'],
};
export const announcementVisibleTo = (a: Announcement, role: Role) => a.audience.some((x) => AUDIENCE_ROLES[x].includes(role)) || a.fromRole === role;

/* ------------------------------ assignments & quizzes ------------------------------ */

const norm = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/[×*]/g, '').replace(/√/g, 'sqrt').replace(/²/g, '^2');
export const isAutoMarked = (q: Question) => q.type === 'mcq' || q.type === 'true_false' || (q.type === 'short' && !!q.correct);
export function autoMark(task: Task, answers: Record<string, string>) {
  const per: Record<string, number> = {};
  let total = 0;
  for (const q of task.questions) {
    if (!isAutoMarked(q)) continue;
    const a = answers[q.id] ?? '';
    const ok = q.type === 'short' ? (q.correct ?? '').split('|').some((c) => c.trim() && norm(c) === norm(a)) : a === q.correct;
    per[q.id] = ok ? q.points : 0;
    total += per[q.id];
  }
  return { per, total };
}
export const needsManualMarking = (t: Task) => t.kind === 'assignment' || t.questions.some((q) => !isAutoMarked(q));
export function taskStateFor(t: Task, sub?: Submission) {
  const nowIso = new Date().toISOString();
  if (sub?.status === 'graded' && t.resultsReleased) return 'released';
  if (sub?.status === 'graded') return 'marked';
  if (sub?.status === 'submitted') return 'submitted';
  if (t.status === 'closed' || nowIso > t.closesAt) return t.latePolicy === 'accepted_marked_late' && t.status !== 'closed' && t.kind === 'assignment' ? 'overdue' : 'missed';
  if (nowIso < t.opensAt) return 'upcoming';
  return sub?.status === 'in_progress' ? 'in_progress' : 'open';
}
export const TASK_STATE_LABEL: Record<string, string> = {
  upcoming: 'Upcoming', open: 'Available', in_progress: 'In progress', submitted: 'Submitted', marked: 'Marked — awaiting release',
  released: 'Graded', overdue: 'Overdue — late submission accepted', missed: 'Closed — not submitted',
};

/* ------------------------------ actions ------------------------------ */

export const actions = {
  markRead(id: string, userId: string) {
    update((d) => {
      const n = d.notifications.find((x) => x.id === id);
      if (n && !n.readBy.includes(userId)) n.readBy.push(userId);
    });
  },
  markAllRead(ids: string[], userId: string) {
    update((d) => d.notifications.forEach((n) => { if (ids.includes(n.id) && !n.readBy.includes(userId)) n.readBy.push(userId); }));
  },

  /* Gradebook workflow */
  submitGradebook(input: { grade: number; section: string; subject: string; teacherId: string; teacherName: string; file: File; marks?: Record<string, MarkRow> }) {
    const id = `gb-${input.grade}${input.section}-${input.subject.replace(/\s+/g, '')}`;
    uploadedFiles.set(id, input.file);
    update((d) => {
      let g = d.gradebooks.find((x) => x.id === id);
      if (!g) {
        g = { id, grade: input.grade, section: input.section, subject: input.subject, teacherId: input.teacherId, status: 'draft', fileName: '', fileSize: 0, marks: {}, history: [] };
        d.gradebooks.push(g);
      }
      g.status = 'submitted';
      g.fileName = input.file.name;
      g.fileSize = input.file.size;
      g.submittedAt = now();
      g.approvedAt = undefined;
      g.returnReason = undefined;
      if (input.marks && Object.keys(input.marks).length) g.marks = input.marks;
      g.history.push({ at: now(), by: input.teacherName, action: `Submitted ${input.file.name} to Principal` });
      notify(d, { title: `Gradebook submitted — ${className(input.grade, input.section)} ${input.subject}`, body: `${input.teacherName} submitted a gradebook for approval.`, link: 'exams-results', toRoles: ['principal'] });
      notify(d, { title: `Teacher submitted ${className(input.grade, input.section)} ${input.subject}`, body: 'Awaiting Principal approval. No processing action needed yet.', link: 'gradebook-processing', toRoles: ['academic_officer'] });
    });
  },
  approveGradebook(id: string, by: string) {
    update((d) => {
      const g = d.gradebooks.find((x) => x.id === id);
      if (!g || g.status !== 'submitted') return;
      g.status = 'approved';
      g.approvedAt = now();
      g.history.push({ at: now(), by, action: 'Approved by Principal' });
      const teacher = d.staff.find((x) => x.id === g.teacherId);
      notify(d, { title: `Gradebook Approved — ${className(g.grade, g.section)}`, body: `${g.subject} (${teacher?.name ?? 'teacher'}) approved on ${fmtDate(g.approvedAt)}. Process Gradebook when all subjects are approved.`, link: 'gradebook-processing', toRoles: ['academic_officer'] });
      notify(d, { title: `Your ${className(g.grade, g.section)} ${g.subject} gradebook was approved`, body: 'The Academic Officer will now prepare the report cards.', link: 'gradebook', toUserIds: [g.teacherId] });
      const all = d.gradebooks.filter((x) => x.grade === g.grade && x.section === g.section);
      if (all.every((x) => x.status === 'approved') && !d.batches.some((b) => b.key === sectionKey(g.grade, g.section))) {
        notify(d, { title: `All gradebooks approved — ${className(g.grade, g.section)}`, body: 'Ready to generate individual gradesheets.', link: 'gradebook-processing', toRoles: ['academic_officer'] });
      }
    });
  },
  returnGradebook(id: string, reason: string, by: string) {
    update((d) => {
      const g = d.gradebooks.find((x) => x.id === id);
      if (!g) return;
      g.status = 'returned';
      g.returnedAt = now();
      g.returnReason = reason;
      g.history.push({ at: now(), by, action: `Returned for correction: ${reason}` });
      notify(d, { title: `Gradebook returned — ${className(g.grade, g.section)} ${g.subject}`, body: reason, link: 'gradebook', toUserIds: [g.teacherId] });
      notify(d, { title: `Principal returned ${className(g.grade, g.section)} ${g.subject} gradebook`, body: reason, link: 'gradebook-processing', toRoles: ['academic_officer'] });
    });
  },

  generateGradesheets(grade: number, section: string, by: string) {
    update((d) => {
      const key = sectionKey(grade, section);
      const kids = d.students.filter((x) => x.grade === grade && x.section === section && x.status === 'active');
      const gbs = d.gradebooks.filter((g) => g.grade === grade && g.section === section);
      const sheets: Record<string, { status: 'draft' | 'requires_correction' | 'reviewed'; teacherRemark: string; academicRemark: string; principalRemark: string; correctionNote?: string }> = {};
      for (const k of kids) {
        const totals = gbs.map((g) => g.marks[k.id]?.total);
        const missing = gbs.filter((g) => g.marks[k.id]?.total == null).map((g) => g.subject);
        const vals = totals.filter((t): t is number => t != null);
        const avg = vals.reduce((a, b) => a + b, 0) / Math.max(1, vals.length);
        sheets[k.id] = {
          status: missing.length ? 'requires_correction' : 'draft',
          teacherRemark: avg >= 80 ? 'Very good performance this period.' : avg >= 70 ? 'Good effort; keep working.' : 'Needs to improve. Extra support recommended.',
          academicRemark: avg >= 70 ? 'Satisfactory academic standing.' : 'Academic support plan advised.',
          principalRemark: '',
          correctionNote: missing.length ? `Missing mark in ${missing.join(', ')} — requires correction and reapproval of the subject gradebook.` : undefined,
        };
      }
      const existing = d.batches.find((b) => b.key === key);
      const entry = { at: now(), by, action: `Generated ${kids.length} gradesheets using grading configuration v${d.grading.version}` };
      if (existing) {
        existing.sheets = sheets;
        existing.status = 'in_progress';
        existing.generatedAt = now();
        existing.history.push(entry);
      } else d.batches.push({ key, grade, section, status: 'in_progress', sheets, generatedAt: now(), history: [entry] });
    });
  },
  setSheet(key: string, studentId: string, patch: Partial<{ status: 'draft' | 'requires_correction' | 'reviewed'; teacherRemark: string; academicRemark: string; principalRemark: string }>) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (b?.sheets[studentId]) Object.assign(b.sheets[studentId], patch);
    });
  },
  reviewAll(key: string) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (!b) return;
      Object.values(b.sheets).forEach((sh) => { if (sh.status === 'draft') sh.status = 'reviewed'; });
    });
  },
  submitBatch(key: string, by: string) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (!b || Object.values(b.sheets).some((x) => x.status !== 'reviewed')) return;
      b.status = 'submitted';
      b.submittedAt = now();
      b.returnComment = undefined;
      b.history.push({ at: now(), by, action: `Submitted ${Object.keys(b.sheets).length} report cards to Principal` });
      notify(d, { title: `Report Cards Ready for Review — ${className(b.grade, b.section)}`, body: `${Object.keys(b.sheets).length} gradesheets submitted by the Academic Officer. Preview and authorize release.`, link: 'report-card-approvals', toRoles: ['principal'] });
    });
  },
  returnBatch(key: string, comment: string, by: string) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (!b) return;
      b.status = 'returned';
      b.returnComment = comment;
      b.history.push({ at: now(), by, action: `Returned for correction: ${comment}` });
      notify(d, { title: `Report Cards Returned for Correction — ${className(b.grade, b.section)}`, body: comment, link: 'report-cards:returned', toRoles: ['academic_officer'] });
    });
  },
  authorizeRelease(key: string, by: string) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (!b || b.status !== 'submitted') return;
      b.status = 'authorized';
      b.authorizedAt = now();
      b.authorizedBy = by;
      b.history.push({ at: now(), by, action: 'Authorized release' });
      notify(d, { title: `Release Authorized — ${className(b.grade, b.section)}`, body: 'You can now release the report cards privately to students and guardians.', link: 'report-cards:authorized', toRoles: ['academic_officer'] });
    });
  },
  releaseBatch(key: string, by: string) {
    update((d) => {
      const b = d.batches.find((x) => x.key === key);
      if (!b || b.status !== 'authorized') return;
      b.status = 'released';
      b.releasedAt = now();
      b.releasedBy = by;
      b.history.push({ at: now(), by, action: `Released ${Object.keys(b.sheets).length} report cards` });
      for (const sid of Object.keys(b.sheets)) {
        notify(d, { title: `Report card available — ${className(b.grade, b.section)}`, body: 'The report card is now available in the portal.', link: 'report-cards', toStudentIds: [sid] });
      }
      notify(d, { title: `${className(b.grade, b.section)} report cards released`, body: `${Object.keys(b.sheets).length} students and their guardians can now view their own report cards.`, link: 'report-card-approvals', toRoles: ['principal'] });
    });
  },

  saveGrading(next: GradingConfig) {
    update((d) => {
      d.gradingHistory.push(d.grading);
      d.grading = { ...next, version: d.grading.version + 1, effectiveFrom: todayISO() };
    });
  },
  saveTemplate(t: ReportTemplate) {
    update((d) => { d.template = t; });
  },
  addPeriod(yearId: string, period: { name: string; kind: 'semester' | 'marking_period' | 'term'; start: string; end: string }) {
    update((d) => { d.years.find((y) => y.id === yearId)?.periods.push({ ...period, id: uid('per') }); });
  },
  setCurrentPeriod(name: string | null) {
    update((d) => { d.school.currentPeriod = name; });
  },
  setResultsPeriod(name: string | null) {
    update((d) => { d.school.resultsPeriod = name; });
  },
  addCalendarEvent(ev: { date: string; title: string; kind: SchoolState['calendar'][number]['kind']; internal: boolean }) {
    update((d) => { d.calendar.push({ ...ev, id: uid('ev') }); });
  },

  /* Registrar */
  registerStudent(input: Omit<SchoolStudent, 'id' | 'studentNo' | 'name' | 'status' | 'previousClasses' | 'yearEntered' | 'parentLinked'>, by: string): string {
    let newId = '';
    update((d) => {
      const year = Number(d.school.academicYear.slice(0, 4));
      const seq = d.students.length + 1;
      newId = uid('st');
      const studentNo = `INNO-${year}-${String(seq).padStart(3, '0')}`;
      d.students.push({ ...input, id: newId, studentNo, name: `${input.firstName} ${input.lastName}`, status: 'active', previousClasses: [], yearEntered: year, parentLinked: false });
      const fee = d.feeStructures.find((f) => input.grade >= f.gradeFrom && input.grade <= f.gradeTo);
      const total = fee?.items.reduce((a, b) => a + b.amount, 0) ?? 0;
      notify(d, { title: `New student enrolled — ${input.firstName} ${input.lastName}`, body: `${studentNo}, ${className(input.grade, input.section)}. Fee account created automatically: ${money(total)}.`, link: 'student-accounts', toRoles: ['finance'] });
      notify(d, { title: `New student in your class — ${className(input.grade, input.section)}`, body: `${input.firstName} ${input.lastName} (${studentNo}) has been enrolled by ${by}.`, link: 'student-lists', toRoles: ['teacher'] });
    });
    return newId;
  },
  updateStudent(id: string, patch: Partial<SchoolStudent>) {
    update((d) => {
      const s = d.students.find((x) => x.id === id);
      if (s) Object.assign(s, patch, patch.firstName || patch.lastName ? { name: `${patch.firstName ?? s.firstName} ${patch.lastName ?? s.lastName}` } : {});
    });
  },
  promoteSection(grade: number, section: string, ids: string[]) {
    update((d) => {
      d.students.filter((s) => ids.includes(s.id)).forEach((s) => {
        s.previousClasses.push(`Grade ${grade}${section}`);
        if (grade >= 12) s.status = 'graduated';
        else s.grade = grade + 1;
      });
    });
  },
  decideApplication(id: string, decision: 'approved' | 'declined') {
    update((d) => { const a = d.applications.find((x) => x.id === id); if (a) a.status = decision; });
  },

  /* Finance */
  recordPayment(input: { studentId: string; amount: number; method: Payment['method']; reference: string; by: string }) {
    let receiptNo = '';
    update((d) => {
      const next = 1001 + d.payments.length;
      receiptNo = `RCT-2026-${next}`;
      d.payments.push({ id: uid('pay'), receiptNo, studentId: input.studentId, amount: input.amount, method: input.method, reference: input.reference || '—', date: todayISO(), recordedBy: input.by });
      const st = d.students.find((x) => x.id === input.studentId);
      notify(d, { title: `Payment received — ${money(input.amount)}`, body: `${st?.name ?? 'Student'}: receipt ${receiptNo} is available to download.`, link: 'payment-history', toStudentIds: [input.studentId] });
      if (/Card|online/i.test(input.method + input.by)) notify(d, { title: `Online payment — ${st?.name ?? ''}`, body: `${money(input.amount)} paid online (${input.method}). Receipt ${receiptNo}.`, link: 'payment-history', toRoles: ['finance'] });
    });
    return receiptNo;
  },
  addConcession(c: { studentId: string; kind: 'Scholarship' | 'Discount' | 'Waiver'; amount: number; reason: string; approvedBy: string }) {
    update((d) => { d.concessions.push({ ...c, id: uid('con'), date: todayISO() }); });
  },
  addExpense(e: Omit<Expense, 'id'>) {
    update((d) => { d.expenses.push({ ...e, id: uid('exp') }); });
  },
  payExpense(id: string) {
    update((d) => { const e = d.expenses.find((x) => x.id === id); if (e) { e.status = 'paid'; e.date = todayISO(); } });
  },
  runPayroll(month: string) {
    update((d) => {
      const r = d.salaryRuns.find((x) => x.month === month);
      if (r) { r.status = 'paid'; r.paidOn = todayISO(); }
      const e = d.expenses.find((x) => x.category === 'Salaries' && x.description.endsWith(month));
      if (e) { e.status = 'paid'; e.date = todayISO(); }
    });
  },
  setFeeItems(gradeFrom: number, items: { name: string; amount: number }[]) {
    update((d) => { const f = d.feeStructures.find((x) => x.gradeFrom === gradeFrom); if (f) f.items = items; });
  },
  setBudget(category: string, budgeted: number) {
    update((d) => { const b = d.budget.find((x) => x.category === category); if (b) b.budgeted = budgeted; else d.budget.push({ category, budgeted }); });
  },
  submitFinancialReport(title: string, by: string) {
    update((d) => notify(d, { title: `Financial report submitted — ${title}`, body: `${by} submitted the report for your review.`, link: 'financial-overview', toRoles: ['principal'] }));
  },

  /* Finance: deposits and reconciliation */
  recordCashDeposit(x: Omit<CashDeposit, 'id'>) {
    update((d) => { (d.cashDeposits ??= []).unshift({ ...x, id: uid('dep') }); });
  },
  reconcile(x: Omit<Reconciliation, 'id' | 'at'>) {
    update((d) => {
      d.reconciliations = (d.reconciliations ?? []).filter((r) => !(r.channel === x.channel && r.month === x.month));
      d.reconciliations.unshift({ ...x, id: uid('rec'), at: now() });
      if (Math.abs(x.statementTotal - x.recordedTotal) >= 1) {
        notify(d, { title: `Reconciliation difference — ${x.channel}`, body: `${x.month}: statement ${x.statementTotal} vs recorded ${x.recordedTotal}. ${x.note}`, link: 'financial-overview', toRoles: ['principal'] });
      }
    });
  },

  /* Learning materials */
  publishMaterial(m: Omit<LearningMaterial, 'id' | 'publishedAt'>) {
    update((d) => {
      d.materials ??= [];
      d.materials.unshift({ ...m, id: uid('mat'), publishedAt: now() });
      const ids = d.students.filter((x) => x.status === 'active' && x.grade === m.grade && x.section === m.section).map((x) => x.id);
      notify(d, { title: `New ${m.subject} material: ${m.title}`, body: `${m.teacherName} shared ${m.kind.replace('_', ' ')} for ${className(m.grade, m.section)}.`, link: 'resources', toStudentIds: ids, studentOnly: true });
    });
  },
  deleteMaterial(id: string) {
    update((d) => { d.materials = (d.materials ?? []).filter((x) => x.id !== id); });
  },

  /* Counseling */
  openCase(c: Omit<CounselingSummary, 'id' | 'openedAt' | 'status'>) {
    let id = '';
    update((d) => { id = uid('cs'); d.counseling.unshift({ notes: [], interventions: [], followUps: [], ...c, id, openedAt: now(), status: 'open' }); });
    return id;
  },
  updateCase(id: string, patch: Partial<Pick<CounselingSummary, 'status' | 'intensity' | 'category' | 'outcome'>>) {
    update((d) => {
      const c = d.counseling.find((x) => x.id === id);
      if (!c) return;
      Object.assign(c, patch);
      if (patch.status === 'closed') c.closedAt = now();
    });
  },
  addCaseNote(id: string, text: string, by: string) {
    update((d) => { const c = d.counseling.find((x) => x.id === id); if (c) (c.notes ??= []).unshift({ id: uid('note'), at: now(), by, text }); });
  },
  addIntervention(id: string, x: { date: string; kind: string; summary: string }, by: string) {
    update((d) => { const c = d.counseling.find((y) => y.id === id); if (c) (c.interventions ??= []).unshift({ ...x, id: uid('iv'), by }); });
  },
  addCaseFollowUp(id: string, due: string, task: string) {
    update((d) => { const c = d.counseling.find((y) => y.id === id); if (c) (c.followUps ??= []).push({ id: uid('fu'), due, task, done: false }); });
  },
  setCaseFollowUpDone(caseId: string, fuId: string, done: boolean) {
    update((d) => { const f = d.counseling.find((y) => y.id === caseId)?.followUps?.find((x) => x.id === fuId); if (f) { f.done = done; f.doneAt = done ? now() : undefined; } });
  },
  addSlots(slots: Omit<CounselingSlot, 'id'>[]) {
    update((d) => { d.counselingSlots ??= []; for (const x of slots) if (!d.counselingSlots.some((y) => y.date === x.date && y.start === x.start)) d.counselingSlots.push({ ...x, id: uid('slot') }); d.counselingSlots.sort((a, b) => `${a.date}${a.start}`.localeCompare(`${b.date}${b.start}`)); });
  },
  removeSlot(id: string) {
    update((d) => { d.counselingSlots = (d.counselingSlots ?? []).filter((x) => x.id !== id || (d.appointments ?? []).some((a) => a.slotId === id && ['requested', 'confirmed'].includes(a.status))); });
  },
  requestAppointment(studentId: string, slotId: string, reason: string) {
    update((d) => {
      const slot = d.counselingSlots?.find((x) => x.id === slotId);
      if (!slot || (d.appointments ?? []).some((a) => a.slotId === slotId && ['requested', 'confirmed'].includes(a.status))) return;
      d.appointments ??= [];
      d.appointments.unshift({ id: uid('apt'), studentId, slotId, date: slot.date, start: slot.start, end: slot.end, reason, status: 'requested', requestedAt: now() });
      const st = d.students.find((x) => x.id === studentId);
      notify(d, { title: `Appointment request — ${st?.name ?? 'a student'}`, body: `${fmtDate(slot.date)} at ${slot.start}. Reason given privately.`, link: 'availability', toRoles: ['counselor'] });
    });
  },
  setAppointmentStatus(id: string, status: CounselingAppointment['status'], note?: string) {
    update((d) => {
      const a = d.appointments?.find((x) => x.id === id);
      if (!a) return;
      a.status = status; if (note !== undefined) a.note = note;
      if (status === 'confirmed' || status === 'declined' || status === 'cancelled') {
        notify(d, { title: `Counseling appointment ${status}`, body: `${fmtDate(a.date)} at ${a.start}${note ? ` — ${note}` : ''}`, link: 'counseling-appointments', toStudentIds: [a.studentId], studentOnly: true });
      }
    });
  },

  /* Settings, delegation, passwords */
  setMutedNotifications(userId: string, muted: string[]) {
    update((d) => { d.userPrefs = { ...d.userPrefs, [userId]: { muted } }; });
  },
  delegateApprovals(x: Omit<Delegation, 'id' | 'createdAt'>) {
    update((d) => {
      d.delegations ??= [];
      for (const old of d.delegations) if (!old.revokedAt) { old.revokedAt = now(); old.revokedBy = `${x.fromName} (replaced)`; }
      d.delegations.unshift({ ...x, id: uid('dlg'), createdAt: now() });
      const what = x.scope.map((k) => (k === 'gradebooks' ? 'gradebook approval' : 'report-card release')).join(' and ');
      notify(d, { title: 'Approvals delegated to you', body: `${x.fromName} delegated ${what} to you from ${fmtDate(x.from)} to ${fmtDate(x.until)}.`, link: 'delegated-approvals', toRoles: ['vice_principal'] });
      notify(d, { title: 'Principal approvals delegated', body: `${x.toName} will handle ${what} until ${fmtDate(x.until)}. Actions are recorded as made on behalf of the Principal.`, link: 'dashboard', toRoles: ['academic_officer'] });
    });
  },
  revokeDelegation(id: string, by: string) {
    update((d) => {
      const x = d.delegations?.find((y) => y.id === id);
      if (!x || x.revokedAt) return;
      x.revokedAt = now(); x.revokedBy = by;
      notify(d, { title: 'Delegation ended', body: `${by} ended the delegation of approvals.`, link: 'dashboard', toRoles: ['vice_principal'] });
    });
  },
  setAccountPassword(accountId: string, passwordHash: string, salt: string) {
    update((d) => { const a = d.accounts.find((x) => x.id === accountId); if (a) { a.passwordHash = passwordHash; a.salt = salt; } });
  },

  /* Analytics */
  setAnalyticsSettings(patch: Partial<AnalyticsSettings>, byName: string) {
    update((d) => {
      d.analytics = { predictive: true, disabledModels: [], ...d.analytics, ...patch };
      notify(d, { title: 'Insights settings changed', body: `${byName} ${d.analytics.predictive ? 'updated' : 'switched off'} predictive insights.`, link: 'insights', toRoles: ['principal', 'academic_officer'] });
    });
  },
  logRiskReview(r: Omit<RiskReview, 'id' | 'at'>) {
    update((d) => {
      d.riskReviews ??= [];
      d.riskReviews.unshift({ ...r, id: uid('rr'), at: now() });
      if (r.action === 'referred_counselor') {
        const st = d.students.find((x) => x.id === r.studentId);
        notify(d, { title: `Referral — ${st?.name ?? 'student'}`, body: `${r.byName} referred ${st?.name ?? 'a student'} after an early-warning flag${r.note ? `: ${r.note}` : '.'}`, link: 'cases', toRoles: ['counselor'] });
        if (!d.counseling.some((c) => c.studentId === r.studentId && c.status !== 'closed')) {
          d.counseling.unshift({ id: uid('cs'), studentId: r.studentId, category: 'Academic concern (early warning)', intensity: r.band === 'high' ? 'medium' : 'low', openedAt: now(), status: 'open', source: 'early_warning', referredBy: r.byName, reason: r.note || 'Flagged by the early-warning model and referred by a staff member.', notes: [], interventions: [], followUps: [] });
        }
      }
    });
  },

  /* Class attendance */
  saveClassRegister(r: Omit<ClassRegister, 'id' | 'recordedAt'>, teacherName: string) {
    update((d) => {
      d.classRegisters ??= [];
      const i = d.classRegisters.findIndex((x) => x.date === r.date && x.grade === r.grade && x.section === r.section);
      // What was on record before this save (an earlier register, or the school's record for the day).
      const before = (id: string) => (i >= 0 ? d.classRegisters?.[i].marks[id] : undefined) ?? null;
      const rec: ClassRegister = { ...r, id: i >= 0 ? d.classRegisters[i].id : uid('reg'), recordedAt: now() };
      if (i >= 0) d.classRegisters[i] = rec; else d.classRegisters.push(rec);
      const absent = Object.entries(r.marks).filter(([, v]) => v === 'absent').map(([k]) => k);
      notify(d, { title: `Attendance recorded — ${className(r.grade, r.section)}`, body: `${teacherName}: ${Object.keys(r.marks).length - absent.length} present or late, ${absent.length} absent (${fmtDate(r.date)}).`, link: 'student-attendance', toRoles: ['vice_principal'] });
      for (const sid of absent.filter((id) => before(id) !== 'absent')) {
        const st = d.students.find((x) => x.id === sid);
        if (st) notify(d, { title: `Absence — ${st.name}`, body: `${st.name} was marked absent from ${className(r.grade, r.section)} on ${fmtDate(r.date)}.`, link: 'attendance', toStudentIds: [sid] });
      }
    });
  },

  /* VP / staff */
  setStaffAttendance(rec: StaffAttendance) {
    update((d) => {
      const i = d.staffAttendance.findIndex((x) => x.staffId === rec.staffId && x.date === rec.date);
      if (i >= 0) d.staffAttendance[i] = rec;
      else d.staffAttendance.push(rec);
    });
  },
  addSubstitution(sub: Omit<Substitution, 'id'>) {
    update((d) => {
      d.substitutions.push({ ...sub, id: uid('sub') });
      const subName = d.staff.find((x) => x.id === sub.substituteId)?.name;
      notify(d, { title: `Substitute assignment — ${className(sub.grade, sub.section)}`, body: `${sub.subject}, ${sub.day} period ${sub.period}. You are covering for ${d.staff.find((x) => x.id === sub.absentTeacherId)?.name}.`, link: 'timetable', toUserIds: [sub.substituteId] });
      if (sub.studentsInformed) {
        notify(d, { title: `Lesson update — ${sub.subject}`, body: `${subName} will take your ${sub.subject} lesson today (period ${sub.period}).`, toRoles: ['student'], link: 'dashboard' });
      }
    });
  },
  updateSubstitution(id: string, patch: Partial<Substitution>) {
    update((d) => { const s = d.substitutions.find((x) => x.id === id); if (s) Object.assign(s, patch); });
  },
  setTimetableSlot(match: { day: WeekDay; period: number; grade: number; section: string }, patch: { subject: string; teacherId: string; room?: string }) {
    update((d) => {
      const s = d.timetable.find((x) => x.day === match.day && x.period === match.period && x.grade === match.grade && x.section === match.section);
      if (!patch.subject) { d.timetable = d.timetable.filter((x) => x !== s); return; }
      if (s) Object.assign(s, patch);
      else d.timetable.push({ ...match, subject: patch.subject, teacherId: patch.teacherId, room: patch.room ?? roomFor(match.grade, match.section) });
      if (d.schedule.status === 'published') d.schedule.status = 'draft';
    });
  },
  setScheduleBlocks(blocks: DayBlock[]) {
    update((d) => {
      const oldLessons = d.schedule.blocks.filter((b) => b.kind === 'lesson').map((b) => b.id);
      const newLessons = blocks.filter((b) => b.kind === 'lesson').map((b) => b.id);
      // Re-number timetable slots so each lesson stays attached to the same time block
      const map = new Map<number, number>();
      oldLessons.forEach((id, i) => { const j = newLessons.indexOf(id); if (j >= 0) map.set(i + 1, j + 1); });
      d.timetable = d.timetable.filter((t) => map.has(t.period)).map((t) => ({ ...t, period: map.get(t.period)! }));
      d.schedule.blocks = blocks;
      d.schedule.status = 'draft';
    });
  },
  setScheduleDays(days: WeekDay[]) {
    update((d) => { d.schedule.days = days; d.timetable = d.timetable.filter((t) => days.includes(t.day)); d.schedule.status = 'draft'; });
  },
  copyDay(grade: number, section: string, from: WeekDay, to: WeekDay) {
    update((d) => {
      d.timetable = d.timetable.filter((t) => !(t.grade === grade && t.section === section && t.day === to));
      d.timetable.push(...d.timetable.filter((t) => t.grade === grade && t.section === section && t.day === from).map((t) => ({ ...t, day: to })));
      d.schedule.status = 'draft';
    });
  },
  clearSectionTimetable(grade: number, section: string) {
    update((d) => { d.timetable = d.timetable.filter((t) => !(t.grade === grade && t.section === section)); d.schedule.status = 'draft'; });
  },
  publishSchedule(effectiveFrom: string, by: string) {
    update((d) => {
      d.schedule.status = 'published';
      d.schedule.publishedAt = now();
      d.schedule.effectiveFrom = effectiveFrom;
      notify(d, { title: 'Weekly timetable published', body: `${by} published the school timetable, effective ${fmtDate(effectiveFrom)}.`, toRoles: ['teacher', 'student', 'parent', 'principal', 'academic_officer'], link: 'timetable' });
    });
  },
  addSection(grade: number, section: string) {
    update((d) => {
      const c = d.school.classes.find((x) => x.grade === grade);
      if (c) { if (!c.sections.includes(section)) c.sections.push(section); c.sections.sort(); }
      else d.school.classes.push({ grade, sections: [section] });
      d.school.classes.sort((a, b) => a.grade - b.grade);
    });
  },
  addOpsLog(entry: Omit<SchoolState['opsLog'][number], 'id' | 'at'>) {
    update((d) => { d.opsLog.unshift({ ...entry, id: uid('op'), at: now() }); });
  },
  submitStaffReport(r: Omit<SchoolState['staffReports'][number], 'id' | 'submittedAt'>) {
    update((d) => {
      d.staffReports.unshift({ ...r, id: uid('sr'), submittedAt: now() });
      notify(d, { title: `Daily report from the Vice Principal — ${fmtDate(r.date)}`, body: r.summary.slice(0, 140), link: 'administrative-reports', toRoles: ['principal'] });
    });
  },

  /* Discipline */
  reportIncident(i: Omit<Incident, 'id' | 'status' | 'investigation' | 'history' | 'parentVisible' | 'reportedAt'>) {
    update((d) => {
      const id = uid('inc');
      d.incidents.unshift({ ...i, id, reportedAt: now(), status: 'new', investigation: [], parentVisible: false, history: [{ at: now(), by: i.reportedByName, action: 'Incident report submitted to Dean' }] });
      const st = d.students.find((x) => x.id === i.studentId);
      notify(d, { title: `New incident report from ${i.reportedByName}`, body: `${i.category} (${i.severity}) — ${st?.name ?? ''}, ${st ? className(st.grade, st.section) : ''}.`, link: 'disciplinary-cases', toRoles: ['dean'] });
    });
  },
  updateIncident(id: string, patch: Partial<Incident>, by: string, action: string) {
    update((d) => {
      const inc = d.incidents.find((x) => x.id === id);
      if (!inc) return;
      Object.assign(inc, patch);
      inc.history.push({ at: now(), by, action });
      const st = d.students.find((x) => x.id === inc.studentId);
      if (patch.status === 'referred_principal') notify(d, { title: `Serious incident referred — ${st?.name}`, body: `${inc.category}. ${inc.outcome ?? ''}`, link: 'discipline-reports', toRoles: ['principal'] });
      if (patch.status === 'referred_counselor') {
        notify(d, { title: `Student referred by the Dean — ${st?.name}`, body: `${inc.category}. A counseling case has been opened.`, link: 'cases', toRoles: ['counselor'] });
        if (!d.counseling.some((c) => c.incidentId === inc.id && c.status !== 'closed')) {
          d.counseling.unshift({ id: uid('cs'), studentId: inc.studentId, category: inc.category, intensity: inc.severity === 'serious' ? 'high' : inc.severity === 'moderate' ? 'medium' : 'low', openedAt: now(), status: 'open', source: 'dean', referredBy: by, incidentId: inc.id, reason: inc.description, notes: [], interventions: [], followUps: [] });
        }
      }
      if (patch.status) notify(d, { title: `Update on your incident report — ${st?.name}`, body: `Status: ${patch.status.replace('_', ' ')}. Investigation notes stay confidential.`, toUserIds: [inc.reportedBy] });
    });
  },
  addInvestigationNote(id: string, note: string, by: string) {
    update((d) => { const inc = d.incidents.find((x) => x.id === id); if (inc) { inc.investigation.push({ at: now(), by, action: note }); if (inc.status === 'new') inc.status = 'investigating'; } });
  },
  notifyParent(studentId: string, title: string, body: string) {
    update((d) => notify(d, { title, body, toStudentIds: [studentId], link: 'notifications' }));
  },
  recordIncidentByDean(i: { studentId: string; category: string; severity: Incident['severity']; location: string; description: string }, by: string) {
    update((d) => {
      d.incidents.unshift({ ...i, id: uid('inc'), reportedBy: 'u3', reportedByName: by, reportedAt: now(), status: 'under_review', investigation: [], parentVisible: false, history: [{ at: now(), by, action: 'Incident recorded by the Dean' }] });
    });
  },
  setComplaint(id: string, patch: Partial<SchoolState['complaints'][number]>) {
    update((d) => { const c = d.complaints.find((x) => x.id === id); if (c) Object.assign(c, patch); });
  },
  addFollowUp(f: { incidentId: string; task: string; due: string }) {
    update((d) => { d.followUps.unshift({ ...f, id: uid('fu'), done: false }); });
  },
  toggleFollowUp(id: string) {
    update((d) => { const f = d.followUps.find((x) => x.id === id); if (f) f.done = !f.done; });
  },
  setLeadership(studentId: string, title: string) {
    update((d) => { d.leadership.push({ id: uid('ld'), studentId, title, since: todayISO() }); });
  },
  removeLeadership(id: string) {
    update((d) => { d.leadership = d.leadership.filter((x) => x.id !== id); });
  },

  /* Communication */
  postAnnouncement(a: Omit<Announcement, 'id' | 'date'>) {
    update((d) => {
      d.announcements.unshift({ ...a, id: uid('an'), date: todayISO() });
      if (a.grade != null) {
        const ids = d.students.filter((x) => x.grade === a.grade && x.section === a.section && x.status === 'active').map((x) => x.id);
        notify(d, { title: `Class announcement: ${a.title}`, body: a.message.slice(0, 160), toStudentIds: ids, link: 'announcements' });
        return;
      }
      const roles = [...new Set(a.audience.flatMap((x) => AUDIENCE_ROLES[x]))].filter((r) => r !== a.fromRole);
      notify(d, { title: `Announcement: ${a.title}`, body: a.message.slice(0, 160), toRoles: roles, link: 'announcements' });
    });
  },
  notifyRoles(roles: Role[], title: string, body: string, link?: string) {
    update((d) => notify(d, { title, body, toRoles: roles, link }));
  },
  sendPrivateStudentNotification(studentId: string, title: string, body: string, from?: string) {
    update((d) => notify(d, { title, body, toStudentIds: [studentId], studentOnly: true, link: 'notifications', from }));
  },
  sendMessage(threadId: string | null, input: { parentUserId: string; staffId: string; staffName: string; studentId: string; subject: string; from: 'parent' | 'staff'; text: string }) {
    update((d) => {
      let t = threadId ? d.threads.find((x) => x.id === threadId) : undefined;
      if (!t) {
        t = { id: uid('th'), parentUserId: input.parentUserId, staffId: input.staffId, staffName: input.staffName, studentId: input.studentId, subject: input.subject, messages: [] };
        d.threads.unshift(t);
      }
      t.messages.push({ from: input.from, at: now(), text: input.text });
      if (input.from === 'parent') notify(d, { title: `Message from a parent — ${t.subject}`, body: input.text.slice(0, 140), toUserIds: [t.staffId], link: 'communication' });
      else notify(d, { title: `New message from ${t.staffName}`, body: input.text.slice(0, 140), toUserIds: [t.parentUserId], link: 'teacher-communication' });
    });
  },
  setMessaging(enabled: boolean) {
    update((d) => { d.school.parentTeacherMessaging = enabled; });
  },

  /* Library */
  addBook(b: Omit<Book, 'id' | 'bookNo'>) {
    update((d) => { const n = d.books.length + 1; d.books.push({ ...b, id: uid('bk'), bookNo: `LIB-${String(n).padStart(4, '0')}` }); });
  },
  updateBook(id: string, patch: Partial<Book>) {
    update((d) => { const b = d.books.find((x) => x.id === id); if (b) Object.assign(b, patch); });
  },
  borrowBook(bookId: string, studentId: string, days: number) {
    update((d) => {
      const due = new Date();
      due.setDate(due.getDate() + days);
      d.loans.push({ id: uid('ln'), bookId, studentId, borrowedAt: todayISO(), dueAt: due.toISOString().slice(0, 10) });
      const b = d.books.find((x) => x.id === bookId);
      notify(d, { title: `Library: you borrowed "${b?.title}"`, body: `Please return by ${fmtDate(due.toISOString())}.`, toStudentIds: [studentId], studentOnly: true, link: 'notifications' });
    });
  },
  returnBook(loanId: string, condition: 'good' | 'damaged', note: string) {
    update((d) => {
      const l = d.loans.find((x) => x.id === loanId);
      if (!l) return;
      l.returnedAt = todayISO();
      l.returnCondition = condition;
      if (condition === 'damaged') d.bookIssues.unshift({ id: uid('bi'), bookId: l.bookId, kind: 'damaged', date: todayISO(), studentId: l.studentId, note: note || 'Returned damaged', resolved: false });
    });
  },
  reportBookIssue(i: { bookId: string; kind: 'damaged' | 'missing'; studentId?: string; note: string }) {
    update((d) => { d.bookIssues.unshift({ ...i, id: uid('bi'), date: todayISO(), resolved: false }); });
  },
  resolveBookIssue(id: string) {
    update((d) => { const i = d.bookIssues.find((x) => x.id === id); if (i) i.resolved = true; });
  },

  /* Accounts (students, parents, staff). Passwords are chosen by the person and stored only as a salted hash. */
  createAccount(a: Omit<Account, 'id' | 'status' | 'activationCode' | 'createdAt'>): Account {
    let out: Account | undefined;
    update((d) => {
      const existing = d.accounts.find((x) => x.email.toLowerCase() === a.email.toLowerCase());
      if (existing) {
        existing.studentIds = [...new Set([...existing.studentIds, ...a.studentIds])];
        out = existing;
        return;
      }
      out = { ...a, email: a.email.trim().toLowerCase(), id: uid('acct'), status: 'invited', activationCode: activationCode(), createdAt: now() };
      d.accounts.push(out);
    });
    return out!;
  },
  activateAccount(id: string, passwordHash: string, salt: string) {
    update((d) => { const a = d.accounts.find((x) => x.id === id); if (a) { a.passwordHash = passwordHash; a.salt = salt; a.status = 'active'; } });
  },
  resetAccess(id: string) {
    update((d) => { const a = d.accounts.find((x) => x.id === id); if (a) { a.status = 'invited'; a.passwordHash = undefined; a.salt = undefined; a.activationCode = activationCode(); } });
  },
  setAccountStatus(id: string, status: Account['status']) {
    update((d) => { const a = d.accounts.find((x) => x.id === id); if (a) a.status = status; });
  },
  importStudents(rows: ImportRow[], by: string) {
    const created: { studentId: string; studentNo: string; name: string }[] = [];
    update((d) => {
      const year = Number(d.school.academicYear.slice(0, 4));
      for (const r of rows) {
        let st = r.existingStudentNo ? d.students.find((x) => x.studentNo === r.existingStudentNo) : undefined;
        if (!st) {
          const seq = d.students.length + 1;
          st = {
            id: uid('st'), studentNo: r.existingStudentNo || `INNO-${r.yearEntered || year}-${String(seq).padStart(3, '0')}`,
            firstName: r.firstName, lastName: r.lastName, name: `${r.firstName} ${r.lastName}`, gender: r.gender, dob: r.dob,
            grade: r.grade, section: r.section, yearEntered: r.yearEntered || year, status: 'active',
            guardianName: r.parentName, guardianRelation: r.relationship || 'Guardian', guardianPhone: r.parentPhone, guardianEmail: r.parentEmail,
            address: r.address, parentLinked: Boolean(r.parentEmail), previousClasses: [],
          };
          d.students.push(st);
        } else {
          Object.assign(st, { grade: r.grade, section: r.section, guardianName: r.parentName, guardianPhone: r.parentPhone, guardianEmail: r.parentEmail, parentLinked: Boolean(r.parentEmail) });
        }
        if (!d.school.classes.some((c) => c.grade === r.grade && c.sections.includes(r.section))) {
          const c = d.school.classes.find((x) => x.grade === r.grade);
          if (c) c.sections = [...c.sections, r.section].sort(); else d.school.classes.push({ grade: r.grade, sections: [r.section] });
        }
        created.push({ studentId: st.id, studentNo: st.studentNo, name: st.name });
        const make = (email: string, name: string, role: Role) => {
          const e = email.trim().toLowerCase();
          const ex = d.accounts.find((x) => x.email === e);
          if (ex) { if (!ex.studentIds.includes(st!.id)) ex.studentIds.push(st!.id); return; }
          d.accounts.push({ id: uid('acct'), email: e, name, role, studentIds: [st!.id], status: 'invited', activationCode: activationCode(), createdAt: now(), createdBy: by });
        };
        if (r.studentEmail) make(r.studentEmail, st.name, 'student');
        if (r.parentEmail) make(r.parentEmail, r.parentName, 'parent');
      }
      notify(d, { title: `${rows.length} students imported`, body: `Fee accounts were created automatically from the fee structure.`, toRoles: ['finance'], link: 'student-accounts' });
    });
    return created;
  },
  /** Developer test accounts appear in the staff list so they can be given classes while testing. */
  ensureStaffRecord(x: { id: string; name: string; email: string; role: Role; position: string }) {
    if (state.staff.some((s) => s.id === x.id)) return;
    update((d) => {
      d.staff.push({ id: x.id, staffNo: `TEST-${x.role.toUpperCase().replace('_', '')}`, name: x.name, role: x.role === 'teacher' ? 'teacher' : 'administration', position: x.position, phone: '', email: x.email, subjects: [], monthlySalary: 0, joined: todayISO() });
    });
  },
  createStaff(input: { name: string; email: string; role: Role; position: string; subjects: string[]; phone: string }, by: string): Account {
    let out: Account | undefined;
    update((d) => {
      const staffId = uid('stf');
      d.staff.push({ id: staffId, staffNo: `STF-${String(d.staff.length + 1).padStart(3, '0')}`, name: input.name, role: input.role === 'teacher' ? 'teacher' : 'administration', position: input.position, phone: input.phone, email: input.email, subjects: input.subjects, monthlySalary: 0, joined: todayISO() });
      out = { id: uid('acct'), email: input.email.trim().toLowerCase(), name: input.name, role: input.role, studentIds: [], staffId, status: 'invited', activationCode: activationCode(), createdAt: now(), createdBy: by };
      d.accounts.push(out);
      d.platformLog.unshift({ id: uid('pl'), at: now(), actor: by, action: `Created ${input.role.replace('_', ' ')} account`, target: input.email });
    });
    return out!;
  },
  setTeacherAssignment(grade: number, section: string, subject: string, teacherId: string) {
    update((d) => {
      const a = d.assignments.find((x) => x.grade === grade && x.section === section && x.subject === subject);
      if (a) a.teacherId = teacherId; else d.assignments.push({ grade, section, subject, teacherId });
      if (!d.gradebooks.some((g) => g.grade === grade && g.section === section && g.subject === subject)) {
        d.gradebooks.push({ id: `gb-${grade}${section}-${subject.replace(/\s+/g, '')}`, grade, section, subject, teacherId, status: 'draft', fileName: '', fileSize: 0, marks: {}, history: [] });
      } else {
        const g = d.gradebooks.find((x) => x.grade === grade && x.section === section && x.subject === subject);
        if (g && g.status === 'draft') g.teacherId = teacherId;
      }
    });
  },

  /* Assignments and online assessments */
  saveTask(t: Omit<Task, 'id' | 'createdAt' | 'resultsReleased'> & { id?: string }): string {
    let id = t.id ?? '';
    update((d) => {
      const existing = t.id ? d.tasks.find((x) => x.id === t.id) : undefined;
      if (existing) { Object.assign(existing, t); return; }
      id = uid('task');
      d.tasks.unshift({ ...t, id, createdAt: now(), resultsReleased: false });
    });
    return id;
  },
  publishTask(id: string, teacherName: string) {
    update((d) => {
      const t = d.tasks.find((x) => x.id === id);
      if (!t) return;
      t.status = 'published';
      const ids = d.students.filter((x) => x.grade === t.grade && x.section === t.section && x.status === 'active').map((x) => x.id);
      notify(d, {
        title: `New ${t.kind === 'quiz' ? 'online assessment' : 'assignment'}: ${t.title}`,
        body: `${t.subject} · ${teacherName}. ${t.kind === 'quiz' ? `Opens ${fmtDate(t.opensAt)}, closes ${fmtDate(t.closesAt)}${t.durationMin ? `, ${t.durationMin} minutes` : ''}.` : `Due ${fmtDate(t.closesAt)}.`}`,
        toStudentIds: ids, link: t.kind === 'quiz' ? 'online-assessments' : 'assignments',
      });
    });
  },
  closeTask(id: string) {
    update((d) => { const t = d.tasks.find((x) => x.id === id); if (t) t.status = 'closed'; });
  },
  deleteTask(id: string) {
    update((d) => { d.tasks = d.tasks.filter((x) => x.id !== id || x.status !== 'draft'); });
  },
  startSubmission(taskId: string, studentId: string): string {
    let id = '';
    update((d) => {
      const ex = d.submissions.find((x) => x.taskId === taskId && x.studentId === studentId);
      if (ex) { id = ex.id; return; }
      id = uid('sub');
      d.submissions.push({ id, taskId, studentId, startedAt: now(), status: 'in_progress', late: false, answers: {}, files: [] });
    });
    return id;
  },
  saveSubmission(id: string, patch: Partial<Pick<Submission, 'answers' | 'text' | 'files'>>) {
    update((d) => { const s = d.submissions.find((x) => x.id === id); if (s && s.status === 'in_progress') Object.assign(s, patch); });
  },
  submitSubmission(id: string) {
    update((d) => {
      const sub = d.submissions.find((x) => x.id === id);
      const t = d.tasks.find((x) => x.id === sub?.taskId);
      if (!sub || !t || sub.status !== 'in_progress') return;
      sub.submittedAt = now();
      sub.late = sub.submittedAt > t.closesAt;
      const m = autoMark(t, sub.answers);
      sub.autoScore = m.total;
      sub.perQuestion = m.per;
      // An auto-marked question answered only with an uploaded file goes to the teacher instead.
      const fileOnly = t.questions.some((q) => isAutoMarked(q) && !(sub.answers[q.id] ?? '').trim() && sub.files.some((f) => f.name.startsWith(`${q.id}__`)));
      if (t.kind === 'quiz' && !needsManualMarking(t) && !fileOnly) { sub.status = 'graded'; sub.score = m.total; sub.gradedAt = now(); }
      else sub.status = 'submitted';
      const st = d.students.find((x) => x.id === sub.studentId);
      notify(d, { title: `${t.kind === 'quiz' ? 'Quiz' : 'Assignment'} submitted — ${st?.name}`, body: `${t.title}${sub.late ? ' (late)' : ''}.`, toUserIds: [t.teacherId], link: `submissions:${t.id}` });
    });
  },
  gradeSubmission(id: string, perQuestion: Record<string, number>, score: number, feedback: string) {
    update((d) => {
      const s = d.submissions.find((x) => x.id === id);
      if (!s) return;
      Object.assign(s, { perQuestion, score, feedback, status: 'graded', gradedAt: now() });
      const t = d.tasks.find((x) => x.id === s.taskId);
      if (t?.resultsReleased) notify(d, { title: `Marked: ${t.title}`, body: `You scored ${score} / ${t.maxMarks}.`, toStudentIds: [s.studentId], link: t.kind === 'quiz' ? 'online-assessments' : 'assignments' });
    });
  },
  releaseResults(taskId: string) {
    update((d) => {
      const t = d.tasks.find((x) => x.id === taskId);
      if (!t) return;
      t.resultsReleased = true;
      for (const s of d.submissions.filter((x) => x.taskId === taskId && x.status === 'graded')) {
        notify(d, { title: `Results released: ${t.title}`, body: `You scored ${s.score} / ${t.maxMarks}.${s.feedback ? ` Feedback: ${s.feedback}` : ''}`, toStudentIds: [s.studentId], link: t.kind === 'quiz' ? 'online-assessments' : 'assignments' });
      }
    });
  },

  /* Library bookings */
  requestBook(bookId: string, studentId: string, note: string) {
    update((d) => {
      d.bookRequests.unshift({ id: uid('br'), bookId, studentId, requestedAt: now(), status: 'pending', note: note || undefined });
      const b = d.books.find((x) => x.id === bookId);
      const st = d.students.find((x) => x.id === studentId);
      notify(d, { title: `New book request — ${b?.title}`, body: `${st?.name} (${st?.studentNo}, ${st ? className(st.grade, st.section) : ''}) requested this book.`, toRoles: ['librarian'], link: 'borrowing:requests' });
    });
  },
  decideBookRequest(id: string, status: 'approved' | 'declined' | 'cancelled', note?: string) {
    update((d) => {
      const r = d.bookRequests.find((x) => x.id === id);
      if (!r) return;
      r.status = status;
      if (note) r.note = note;
      const b = d.books.find((x) => x.id === r.bookId);
      if (status === 'approved') {
        const p = new Date(); p.setDate(p.getDate() + 3);
        r.pickupBy = p.toISOString().slice(0, 10);
        notify(d, { title: `Book ready for pickup — ${b?.title}`, body: `Collect it from the library by ${fmtDate(r.pickupBy)}. Bring your student ID.`, toStudentIds: [r.studentId], studentOnly: true, link: 'library' });
      }
      if (status === 'declined') notify(d, { title: `Book request declined — ${b?.title}`, body: note || 'Please speak to the librarian.', toStudentIds: [r.studentId], studentOnly: true, link: 'library' });
    });
  },
  issueFromRequest(id: string, days: number) {
    update((d) => {
      const r = d.bookRequests.find((x) => x.id === id);
      if (!r) return;
      r.status = 'collected';
      const due = new Date(); due.setDate(due.getDate() + days);
      d.loans.push({ id: uid('ln'), bookId: r.bookId, studentId: r.studentId, borrowedAt: todayISO(), dueAt: due.toISOString().slice(0, 10) });
    });
  },

  /* Private message replies (student ↔ counselor) */
  replyToNotification(id: string, reply: { from: 'student' | 'staff'; name: string; text: string }) {
    update((d) => {
      const n = d.notifications.find((x) => x.id === id);
      if (!n) return;
      n.replies = [...(n.replies ?? []), { ...reply, at: now() }];
      if (reply.from === 'student') {
        notify(d, { title: `Reply from ${reply.name}`, body: `Re: ${n.title} — ${reply.text.slice(0, 120)}`, toRoles: ['counselor'], link: 'student-support-notifications' });
      } else {
        n.readBy = [];
        notify(d, { title: `New reply from the Guidance Counselor`, body: `Re: ${n.title}`, toStudentIds: n.toStudentIds, studentOnly: true, link: `notifications:${n.id}` });
      }
    });
  },

  /* Payments configuration */
  setWallets(w: MobileMoneyWallet[]) {
    update((d) => { d.school.mobileMoney = w; });
  },
  setBank(bank: SchoolState['school']['bank']) {
    update((d) => { d.school.bank = bank; });
  },
  setSchoolProfile(patch: Partial<Pick<SchoolState['school'], 'name' | 'address' | 'phone' | 'email' | 'motto'>>) {
    update((d) => { Object.assign(d.school, patch); });
  },
  setReportTemplateFile(meta: SchoolState['reportTemplateFile']) {
    update((d) => { d.reportTemplateFile = meta; });
  },

  /* Platform */
  createSchool(t: Omit<SchoolState['tenants'][number], 'id' | 'students' | 'staff' | 'storageGb'>, by: string) {
    update((d) => {
      d.tenants.push({ ...t, id: uid('sch'), students: 0, staff: 1, storageGb: 0 });
      d.platformLog.unshift({ id: uid('pl'), at: now(), actor: by, action: 'Created school deployment', target: t.name });
    });
  },
  setTenant(id: string, patch: Partial<SchoolState['tenants'][number]>, by: string, action: string) {
    update((d) => {
      const t = d.tenants.find((x) => x.id === id);
      if (t) Object.assign(t, patch);
      d.platformLog.unshift({ id: uid('pl'), at: now(), actor: by, action, target: t?.name ?? id });
    });
  },
  setTicket(id: string, status: 'open' | 'in_progress' | 'resolved') {
    update((d) => { const t = d.tickets.find((x) => x.id === id); if (t) t.status = status; });
  },
  runBackup(by: string) {
    update((d) => {
      d.backups.unshift({ id: uid('bk'), at: now(), sizeGb: d.backups[0]?.sizeGb ?? 34, kind: 'manual', status: 'completed' });
      d.platformLog.unshift({ id: uid('pl'), at: now(), actor: by, action: 'Manual backup completed', target: 'All tenants' });
    });
  },
  logPlatform(actor: string, action: string, target: string, justification?: string) {
    update((d) => { d.platformLog.unshift({ id: uid('pl'), at: now(), actor, action, target, justification }); });
  },
};

export { teacherTotal };
