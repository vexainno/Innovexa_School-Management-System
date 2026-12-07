/**
 * Builds the model features for each student from the school's live records.
 * Definitions mirror data-science/innosys_ds/features.py and the SQL view
 * analytics.student_features (sql/analytics_schema.sql). Change all three together.
 */
import type { SchoolState, SchoolStudent } from '@/store/types';
import { feeAccount, schoolDays, studentAttendance } from '@/store/store';
import { todayISO } from '@/store/defaults';

export type FeatureKey =
  | 'att_rate_20' | 'att_trend' | 'late_rate_20' | 'avg_so_far' | 'subjects_below_pass' | 'missing_work_rate'
  | 'prev_avg' | 'incidents_term' | 'serious_incident' | 'fee_arrears' | 'repeated_grade' | 'paid_vs_due'
  | 'instalments_missed' | 'days_since_payment' | 'has_concession';
export type FeatureVector = Record<FeatureKey, number | null>;

export const FEATURE_KEYS: FeatureKey[] = [
  'att_rate_20', 'att_trend', 'late_rate_20', 'avg_so_far', 'subjects_below_pass', 'missing_work_rate', 'prev_avg',
  'incidents_term', 'serious_incident', 'fee_arrears', 'repeated_grade', 'paid_vs_due', 'instalments_missed',
  'days_since_payment', 'has_concession',
];

const DAY = 86_400_000;
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / DAY);

/** Start of the current marking period (falls back to 60 days ago when no period is configured). */
export function periodStart(s: SchoolState, today = todayISO()): string {
  const periods = s.years.flatMap((y) => y.periods);
  const current = periods.find((p) => p.id === s.school.currentPeriod) ?? periods.find((p) => p.start <= today && p.end >= today && p.kind !== 'semester');
  if (current) return current.start;
  const d = new Date(`${today}T12:00:00`); d.setDate(d.getDate() - 60);
  return d.toISOString().slice(0, 10);
}

/** A subject's mark so far: the total when complete, otherwise the weighted share of the components recorded. */
export function subjectSoFar(s: SchoolState, row: Record<string, number | null> | undefined): number | null {
  if (!row) return null;
  if (row.total != null) return row.total;
  let got = 0; let weight = 0;
  for (const c of s.grading.components) {
    const v = row[c.key];
    if (v != null) { got += (v / c.maxMarks) * c.weight; weight += c.weight; }
  }
  return weight ? (got / weight) * 100 : null;
}

export interface FeatureContext {
  today: string;
  days20: string[];
  periodStart: string;
}

export function featureContext(s: SchoolState, today = todayISO()): FeatureContext {
  return { today, days20: schoolDays(20, today), periodStart: periodStart(s, today) };
}

export function studentFeatures(s: SchoolState, st: SchoolStudent, ctx: FeatureContext): FeatureVector {
  // Attendance: days20[0] is the most recent school day.
  // Only days with a register count; with no registers yet these are unknown (null), not zero.
  const marks = ctx.days20.map((d) => studentAttendance(st.id, d));
  const attended = (m: string | null) => m === 'present' || m === 'late';
  const known = (xs: (string | null)[]) => xs.filter((x): x is string => x != null);
  const rate = (xs: (string | null)[]) => (known(xs).length ? known(xs).filter(attended).length / known(xs).length : null);
  const att_rate_20 = rate(marks);
  const recent = rate(marks.slice(0, 10)); const before = rate(marks.slice(10, 20));
  const att_trend = recent != null && before != null ? recent - before : null;
  const late_rate_20 = known(marks).length ? known(marks).filter((m) => m === 'late').length / known(marks).length : null;

  // Marks recorded so far (drafts are the teacher's private work and are excluded).
  const subjects = s.gradebooks
    .filter((g) => g.grade === st.grade && g.section === st.section && g.status !== 'draft')
    .map((g) => subjectSoFar(s, g.marks[st.id] as unknown as Record<string, number | null>))
    .filter((x): x is number => x != null);
  const avg_so_far = subjects.length ? subjects.reduce((a, b) => a + b, 0) / subjects.length : null;
  const subjects_below_pass = subjects.length ? subjects.filter((x) => x < s.grading.passMark).length / subjects.length : null;

  // Work due so far in the student's class that was not submitted on time.
  const due = s.tasks.filter((t) => t.status !== 'draft' && t.grade === st.grade && t.section === st.section && t.closesAt.slice(0, 10) < ctx.today);
  const missed = due.filter((t) => {
    const sub = s.submissions.find((x) => x.taskId === t.id && x.studentId === st.id);
    return !sub || sub.status === 'in_progress' || sub.late;
  }).length;
  const missing_work_rate = due.length ? missed / due.length : null;

  const incidents = s.incidents.filter((i) => i.studentId === st.id && i.reportedAt.slice(0, 10) >= ctx.periodStart);

  // Fees, against the instalment plan.
  const acc = feeAccount(s, st.id);
  const net = Math.max(0, acc.charged - acc.concessions);
  const plan = acc.structure?.instalments ?? [];
  const passed = plan.filter((i) => i.due <= ctx.today);
  const dueByToday = passed.length ? (passed.reduce((a, i) => a + i.percent, 0) / 100) * net : 0;
  let cumulative = 0;
  const instalments_missed = passed.filter((i) => { cumulative += (i.percent / 100) * net; return acc.paid < cumulative - 0.5; }).length;
  const paidDates = acc.payments.map((p) => p.date.slice(0, 10)).sort();
  const lastPayment = paidDates[paidDates.length - 1];
  const since = lastPayment ?? passed[0]?.due;

  const grades = st.previousClasses.map((c) => Number(c.match(/\d+/)?.[0])).filter(Boolean);

  return {
    att_rate_20, att_trend, late_rate_20, avg_so_far, subjects_below_pass, missing_work_rate,
    prev_avg: null, // filled from the previous period's released report cards once the school has them
    incidents_term: incidents.length,
    serious_incident: incidents.some((i) => i.severity === 'serious') ? 1 : 0,
    fee_arrears: net > 0 ? Math.max(0, dueByToday - acc.paid) / net : 0,
    repeated_grade: grades.includes(st.grade) || new Set(grades).size < grades.length ? 1 : 0,
    paid_vs_due: dueByToday > 0 ? Math.min(1.5, acc.paid / dueByToday) : 1,
    instalments_missed,
    days_since_payment: since ? Math.min(8, Math.max(0, daysBetween(since, ctx.today)) / 30) : 0,
    has_concession: acc.concessions > 0 ? 1 : 0,
  };
}
