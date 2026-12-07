/**
 * Descriptive analytics (SRS 9.1, DS-01 to DS-08) and the enrollment forecast (DS-13).
 * Everything here is counting and averaging the school's own records; no model is involved.
 */
import type { SchoolState, SchoolStudent, Task } from '@/store/types';
import { activeStudents, feeAccount, isAutoMarked, schoolDays, studentAttendance, studentAverage } from '@/store/store';
import { todayISO } from '@/store/defaults';
import { subjectSoFar } from './features';

const round1 = (x: number) => Math.round(x * 10) / 10;
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const sd = (xs: number[]) => { const m = mean(xs); return xs.length > 1 ? Math.sqrt(mean(xs.map((x) => (x - m) ** 2))) : 0; };
const DAY = 86_400_000;
const age = (iso: string, today = todayISO()) => Math.floor((Date.parse(`${today}T12:00:00`) - Date.parse(`${iso.slice(0, 10)}T12:00:00`)) / DAY);

/* ----------------------------- DS-02 Attendance ----------------------------- */

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

export interface AttendanceInsights {
  days: number;
  rate: number;
  byGrade: { grade: number; rate: number; students: number }[];
  bySection: { grade: number; section: string; rate: number }[];
  byWeekday: { day: string; rate: number }[];
  weekly: { week: string; rate: number }[];
  chronic: { student: SchoolStudent; absentDays: number; rate: number; lateDays: number; recorded: number }[];
  recordedDays: number;
  counts: { present: number; absent: number; late: number; excused: number };
}

/** Chronic absence = missed (absent or excused) at least 10% of school days in the window. */
export function attendanceInsights(s: SchoolState, students = activeStudents(s), windowDays = 40): AttendanceInsights {
  const days = schoolDays(windowDays);
  const counts = { present: 0, absent: 0, late: 0, excused: 0 };
  const perStudent = new Map<string, { att: number; absent: number; late: number; rec: number }>();
  const perDay = new Map<string, { att: number; n: number }>();
  for (const st of students) {
    const row = { att: 0, absent: 0, late: 0, rec: 0 };
    for (const d of days) {
      const m = studentAttendance(st.id, d);
      if (!m) continue;   // no register taken that day: not counted either way
      counts[m]++; row.rec++;
      const ok = m === 'present' || m === 'late';
      if (ok) row.att++; else row.absent++;
      if (m === 'late') row.late++;
      const pd = perDay.get(d) ?? { att: 0, n: 0 }; pd.n++; if (ok) pd.att++; perDay.set(d, pd);
    }
    perStudent.set(st.id, row);
  }
  const rateOf = (list: SchoolStudent[]) => { const r = list.map((x) => perStudent.get(x.id)!); const n = r.reduce((a, b) => a + b.rec, 0); return n ? round1((r.reduce((a, b) => a + b.att, 0) / n) * 100) : 0; };
  const grades = [...new Set(students.map((x) => x.grade))].sort((a, b) => a - b);
  const byWeekday = WEEKDAYS.map((day) => {
    const ds = days.filter((d) => WEEKDAYS[new Date(`${d}T12:00:00`).getDay() - 1] === day).map((d) => perDay.get(d)).filter((x): x is { att: number; n: number } => !!x);
    const n = ds.reduce((a, b) => a + b.n, 0);
    return { day, rate: n ? round1((ds.reduce((a, b) => a + b.att, 0) / n) * 100) : 0 };
  });
  const weeks = new Map<string, { att: number; n: number }>();
  for (const d of [...days].reverse()) {
    const dt = new Date(`${d}T12:00:00`); dt.setDate(dt.getDate() - (dt.getDay() - 1));
    const k = dt.toISOString().slice(0, 10);
    const w = weeks.get(k) ?? { att: 0, n: 0 }; const pd = perDay.get(d); if (pd) { w.att += pd.att; w.n += pd.n; } weeks.set(k, w);
  }
  return {
    days: days.length,
    rate: rateOf(students),
    byGrade: grades.map((grade) => { const l = students.filter((x) => x.grade === grade); return { grade, rate: rateOf(l), students: l.length }; }),
    bySection: grades.flatMap((grade) => [...new Set(students.filter((x) => x.grade === grade).map((x) => x.section))].sort().map((section) => ({ grade, section, rate: rateOf(students.filter((x) => x.grade === grade && x.section === section)) }))),
    byWeekday,
    weekly: [...weeks.entries()].filter(([, w]) => w.n > 0).map(([week, w]) => ({ week, rate: round1((w.att / w.n) * 100) })),
    // Chronic absence needs enough recorded days to mean anything (at least 5).
    chronic: students
      .map((student) => { const r = perStudent.get(student.id)!; return { student, absentDays: r.absent, lateDays: r.late, recorded: r.rec, rate: r.rec ? round1((r.att / r.rec) * 100) : 0 }; })
      .filter((x) => x.recorded >= 5 && x.absentDays / x.recorded >= 0.1)
      .sort((a, b) => b.absentDays - a.absentDays),
    recordedDays: [...perDay.keys()].length,
    counts,
  };
}

/* ----------------------------- DS-01 / DS-03 Academic ----------------------------- */

export interface SubjectRow { subject: string; average: number; passRate: number; spread: number; students: number }
export interface TeacherSectionRow { grade: number; section: string; subject: string; teacherId: string; average: number; passRate: number; students: number; status: string }

export function academicInsights(s: SchoolState) {
  const active = new Set(activeStudents(s).map((x) => x.id));
  const pass = s.grading.passMark;
  const bySubject = new Map<string, number[]>();
  const sections: TeacherSectionRow[] = [];
  for (const g of s.gradebooks.filter((x) => x.status !== 'draft')) {
    const vals = Object.entries(g.marks).filter(([id]) => active.has(id)).map(([, m]) => subjectSoFar(s, m as unknown as Record<string, number | null>)).filter((x): x is number => x != null);
    if (!vals.length) continue;
    bySubject.set(g.subject, [...(bySubject.get(g.subject) ?? []), ...vals]);
    sections.push({ grade: g.grade, section: g.section, subject: g.subject, teacherId: g.teacherId, average: round1(mean(vals)), passRate: round1((vals.filter((v) => v >= pass).length / vals.length) * 100), students: vals.length, status: g.status });
  }
  const subjects: SubjectRow[] = [...bySubject.entries()].map(([subject, v]) => ({
    subject, average: round1(mean(v)), passRate: round1((v.filter((x) => x >= pass).length / v.length) * 100), spread: round1(sd(v)), students: v.length,
  })).sort((a, b) => a.passRate - b.passRate);
  const averages = activeStudents(s).map((st) => studentAverage(s, st.id)).filter((x): x is number => x != null);
  const bins = [0, 50, 60, 70, 80, 90].map((lo, i, arr) => {
    const hi = arr[i + 1] ?? 101;
    return { label: hi === 101 ? `${lo}–100` : `${lo}–${hi - 1}`, count: averages.filter((a) => a >= lo && a < hi).length, below: lo < pass };
  });
  return { subjects, sections, distribution: bins, students: averages.length, schoolAverage: round1(mean(averages)), passRate: averages.length ? round1((averages.filter((a) => a >= pass).length / averages.length) * 100) : 0 };
}

/* ----------------------------- DS-04 Item analysis ----------------------------- */

export interface ItemRow {
  id: string; number: number; text: string; type: string; points: number;
  correctRate: number | null; discrimination: number | null; answered: number;
  options?: { label: string; picked: number; correct: boolean }[];
  flags: string[];
}

/**
 * Per-question difficulty (share answering correctly) and discrimination (how much better the
 * top 27% of students did than the bottom 27% on that question), for auto-marked questions.
 */
export function itemAnalysis(s: SchoolState, task: Task): { submissions: number; items: ItemRow[]; averagePercent: number | null } {
  const subs = s.submissions.filter((x) => x.taskId === task.id && x.status !== 'in_progress');
  const total = (sub: typeof subs[number]) => sub.score ?? sub.autoScore ?? 0;
  const ranked = [...subs].sort((a, b) => total(b) - total(a));
  const g = Math.max(1, Math.round(ranked.length * 0.27));
  const upper = ranked.slice(0, g); const lower = ranked.slice(-g);
  const correct = (q: Task['questions'][number], ans: string | undefined) => {
    if (ans == null || ans === '') return false;
    if (q.type === 'short') return (q.correct ?? '').split('|').map((x) => x.trim().toLowerCase()).includes(ans.trim().toLowerCase());
    return ans === q.correct;
  };
  const items = task.questions.map((q, i): ItemRow => {
    const flags: string[] = [];
    if (!isAutoMarked(q)) {
      const marked = subs.map((x) => x.perQuestion?.[q.id]).filter((x): x is number => x != null);
      return { id: q.id, number: i + 1, text: q.text, type: q.type, points: q.points, correctRate: marked.length ? round1((mean(marked) / q.points) * 100) : null, discrimination: null, answered: marked.length, flags: marked.length ? [] : ['Not marked yet'] };
    }
    const answered = subs.filter((x) => (x.answers[q.id] ?? '') !== '');
    const rate = subs.length ? subs.filter((x) => correct(q, x.answers[q.id])).length / subs.length : null;
    const disc = subs.length >= 6 ? upper.filter((x) => correct(q, x.answers[q.id])).length / upper.length - lower.filter((x) => correct(q, x.answers[q.id])).length / lower.length : null;
    if (rate != null && rate < 0.3) flags.push('Very hard — check the question and the answer key');
    if (rate != null && rate > 0.9) flags.push('Very easy');
    if (disc != null && disc < 0) flags.push('Weaker students did better — check the answer key');
    else if (disc != null && disc < 0.15 && rate != null && rate >= 0.3 && rate <= 0.9) flags.push('Does not separate strong and weak students');
    const options = q.type === 'mcq' ? (q.options ?? []).map((label, j) => ({ label, picked: subs.filter((x) => x.answers[q.id] === String(j)).length, correct: String(j) === q.correct })) : q.type === 'true_false' ? ['true', 'false'].map((v) => ({ label: v === 'true' ? 'True' : 'False', picked: subs.filter((x) => x.answers[q.id] === v).length, correct: v === q.correct })) : undefined;
    if (options && subs.length >= 10) for (const o of options) if (!o.correct && o.picked === 0) flags.push(`Nobody chose "${o.label}" — replace this option`);
    return { id: q.id, number: i + 1, text: q.text, type: q.type, points: q.points, correctRate: rate == null ? null : round1(rate * 100), discrimination: disc == null ? null : Math.round(disc * 100) / 100, answered: answered.length, options, flags };
  });
  return { submissions: subs.length, items, averagePercent: subs.length ? round1((mean(subs.map(total)) / Math.max(1, task.maxMarks)) * 100) : null };
}

/* ----------------------------- DS-05 Fees ----------------------------- */

export function feeInsights(s: SchoolState, today = todayISO()) {
  const accounts = activeStudents(s).map((st) => ({ st, acc: feeAccount(s, st.id) }));
  const net = accounts.reduce((a, x) => a + Math.max(0, x.acc.charged - x.acc.concessions), 0);
  const paid = accounts.reduce((a, x) => a + x.acc.paid, 0);
  const buckets = [
    { label: 'Not yet due', amount: 0, students: 0 },
    { label: '1–30 days late', amount: 0, students: 0 },
    { label: '31–60 days late', amount: 0, students: 0 },
    { label: 'Over 60 days late', amount: 0, students: 0 },
  ];
  for (const { acc } of accounts) {
    if (acc.balance <= 0) continue;
    const days = acc.overdueSince ? age(acc.overdueSince, today) : -1;
    const b = days < 0 ? buckets[0] : days <= 30 ? buckets[1] : days <= 60 ? buckets[2] : buckets[3];
    b.amount += acc.balance; b.students++;
  }

  // Month-end forecast: this month so far + recent daily run-rate x remaining school days, with a range.
  const month = today.slice(0, 7);
  const collected = s.payments.filter((p) => p.date.startsWith(month)).reduce((a, p) => a + p.amount, 0);
  const recentDays = schoolDays(40, today);
  const daily = recentDays.map((d) => s.payments.filter((p) => p.date.slice(0, 10) === d).reduce((a, p) => a + p.amount, 0));
  const end = new Date(`${today}T12:00:00`); end.setMonth(end.getMonth() + 1, 0);
  const remaining = schoolDays(40, end.toISOString().slice(0, 10)).filter((d) => d > today && d.startsWith(month)).length;
  const rate = mean(daily); const spread = sd(daily) * Math.sqrt(Math.max(1, remaining));
  const forecast = { collectedSoFar: collected, remainingSchoolDays: remaining, dailyRate: Math.round(rate), expected: Math.round(collected + rate * remaining), low: Math.round(Math.max(collected, collected + rate * remaining - 1.28 * spread)), high: Math.round(collected + rate * remaining + 1.28 * spread) };

  const months = [...new Set(s.payments.map((p) => p.date.slice(0, 7)))].sort().slice(-6);
  return {
    net, paid, outstanding: Math.max(0, net - paid), collectionRate: net ? round1((paid / net) * 100) : 0,
    buckets, forecast,
    monthly: months.map((m) => ({ month: m, amount: s.payments.filter((p) => p.date.startsWith(m)).reduce((a, p) => a + p.amount, 0) })),
    byMethod: [...new Set(s.payments.map((p) => p.method))].map((method) => ({ method, amount: s.payments.filter((p) => p.method === method).reduce((a, p) => a + p.amount, 0) })).sort((a, b) => b.amount - a.amount),
    byGrade: [...new Set(accounts.map((x) => x.st.grade))].sort((a, b) => a - b).map((grade) => {
      const l = accounts.filter((x) => x.st.grade === grade); const n = l.reduce((a, x) => a + Math.max(0, x.acc.charged - x.acc.concessions), 0);
      return { grade, rate: n ? round1((l.reduce((a, x) => a + x.acc.paid, 0) / n) * 100) : 0 };
    }),
  };
}

/* ----------------------------- DS-06 Teacher punctuality ----------------------------- */

export function punctualityInsights(s: SchoolState, windowDays = 20) {
  const days = new Set(schoolDays(windowDays));
  const start = s.schedule.blocks[0]?.start ?? '08:00';
  const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
  const teachers = s.staff.filter((x) => x.role === 'teacher');
  const rows = teachers.map((t) => {
    const recs = s.staffAttendance.filter((a) => a.staffId === t.id && days.has(a.date));
    const c = { present: 0, late: 0, absent: 0, on_leave: 0 };
    const lateMins: number[] = [];
    for (const r of recs) {
      if (r.status === 'not_recorded') continue;
      c[r.status]++;
      if (r.status === 'late' && r.arrival) lateMins.push(Math.max(0, toMin(r.arrival) - toMin(start)));
    }
    const worked = c.present + c.late;
    return {
      teacher: t, ...c, recorded: c.present + c.late + c.absent + c.on_leave,
      onTimeRate: worked ? round1((c.present / worked) * 100) : null,
      avgMinutesLate: lateMins.length ? Math.round(mean(lateMins)) : 0,
      covered: s.substitutions.filter((x) => x.substituteId === t.id && days.has(x.date)).length,
      neededCover: s.substitutions.filter((x) => x.absentTeacherId === t.id && days.has(x.date)).length,
    };
  });
  const rec = rows.reduce((a, r) => a + r.present + r.late, 0);
  return { rows: rows.sort((a, b) => (a.onTimeRate ?? 101) - (b.onTimeRate ?? 101)), onTimeRate: rec ? round1((rows.reduce((a, r) => a + r.present, 0) / rec) * 100) : null, days: days.size, schoolStart: start };
}

/* ----------------------------- DS-07 Library ----------------------------- */

export function libraryInsights(s: SchoolState, today = todayISO()) {
  const months = [...new Set(s.loans.map((l) => l.borrowedAt.slice(0, 7)))].sort().slice(-6);
  const byBook = new Map<string, number>();
  for (const l of s.loans) byBook.set(l.bookId, (byBook.get(l.bookId) ?? 0) + 1);
  const open = s.loans.filter((l) => !l.returnedAt);
  const overdue = open.filter((l) => l.dueAt.slice(0, 10) < today);
  const borrowers = new Set(s.loans.filter((l) => age(l.borrowedAt, today) <= 90).map((l) => l.studentId));
  const active = activeStudents(s);
  const cats = new Map<string, number>();
  for (const l of s.loans) { const b = s.books.find((x) => x.id === l.bookId); if (b) cats.set(b.category, (cats.get(b.category) ?? 0) + 1); }
  return {
    totalLoans: s.loans.length, onLoan: open.length, overdue: overdue.length,
    overdueRate: open.length ? round1((overdue.length / open.length) * 100) : 0,
    activeBorrowerShare: active.length ? round1((active.filter((x) => borrowers.has(x.id)).length / active.length) * 100) : 0,
    monthly: months.map((m) => ({ month: m, loans: s.loans.filter((l) => l.borrowedAt.startsWith(m)).length })),
    topTitles: [...byBook.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([id, n]) => ({ book: s.books.find((b) => b.id === id), loans: n })),
    byCategory: [...cats.entries()].map(([category, loans]) => ({ category, loans })).sort((a, b) => b.loans - a.loans),
    neverBorrowed: s.books.filter((b) => !byBook.has(b.id)).length,
  };
}

/* ----------------------------- DS-13 Enrollment forecast ----------------------------- */

/**
 * Next year's students per grade: this year's students in the grade below who are expected to
 * continue (1 − their non-return risk), plus admissions expected for that grade.
 */
export function enrollmentForecast(s: SchoolState, nonReturn: Map<string, number>, classSize = 40) {
  const active = activeStudents(s);
  const grades = s.school.classes.map((c) => c.grade).sort((a, b) => a - b);
  const lowest = grades[0]; const highest = grades[grades.length - 1];
  const year = Number(todayISO().slice(0, 4));
  const decided = s.applications.filter((a) => a.status !== 'pending');
  const acceptance = decided.length ? decided.filter((a) => a.status === 'approved').length / decided.length : 0.7;
  return grades.map((grade) => {
    const current = active.filter((x) => x.grade === grade).length;
    const fromBelow = grade === lowest ? 0 : active.filter((x) => x.grade === grade - 1).reduce((a, x) => a + (1 - (nonReturn.get(x.id) ?? 0.06)), 0);
    const apps = s.applications.filter((a) => a.applyingFor === grade);
    const admitted = apps.filter((a) => a.status === 'approved').length + apps.filter((a) => a.status === 'pending').length * acceptance;
    // New entrants this year at this grade show the usual intake beyond formal applications.
    const usualIntake = active.filter((x) => x.grade === grade && x.yearEntered >= year).length;
    const projected = Math.round(fromBelow + Math.max(admitted, usualIntake));
    const sections = s.school.classes.find((c) => c.grade === grade)?.sections.length ?? 1;
    return { grade, current, continuing: Math.round(fromBelow), admissions: Math.round(Math.max(admitted, usualIntake)), projected, sectionsNow: sections, sectionsNeeded: Math.max(1, Math.ceil(projected / classSize)), leaving: grade === highest ? current : 0 };
  });
}
