/**
 * Starting configuration for a school deployment. The school starts empty: no students, staff,
 * classes, fees or records. Only sensible defaults that the school then edits are provided:
 * a grading scale, a school-day schedule, a report-card layout and subject suggestions.
 */
import type { DayBlock, GradingConfig, MarkRow, ReportTemplate, SchoolState, TimetableSlot } from './types';

/** Bump when the stored record format changes in a way older saved data cannot be read. */
export const STORAGE_VERSION = 8;

export const todayISO = () => new Date().toISOString().slice(0, 10);

export const DAYS: TimetableSlot['day'][] = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

/** A typical Liberian school day; the Vice Principal changes it in the Timetable Builder. */
export const DEFAULT_BLOCKS: DayBlock[] = [
  { id: 'b0', kind: 'assembly', label: 'Morning assembly', start: '07:45', end: '08:00' },
  { id: 'b1', kind: 'lesson', label: 'Period 1', start: '08:00', end: '08:45' },
  { id: 'b2', kind: 'lesson', label: 'Period 2', start: '08:45', end: '09:30' },
  { id: 'b3', kind: 'lesson', label: 'Period 3', start: '09:30', end: '10:15' },
  { id: 'b4', kind: 'break', label: 'Short break', start: '10:15', end: '10:45' },
  { id: 'b5', kind: 'lesson', label: 'Period 4', start: '10:45', end: '11:30' },
  { id: 'b6', kind: 'lesson', label: 'Period 5', start: '11:30', end: '12:15' },
  { id: 'b7', kind: 'lunch', label: 'Lunch', start: '12:15', end: '13:00' },
  { id: 'b8', kind: 'lesson', label: 'Period 6', start: '13:00', end: '13:45' },
  { id: 'b9', kind: 'lesson', label: 'Period 7', start: '13:45', end: '14:30' },
  { id: 'b10', kind: 'dismissal', label: 'Dismissal', start: '14:30', end: '14:40' },
];

/** Suggested subjects (Liberian curriculum) offered when the Academic Officer sets up a grade. */
export const JUNIOR_SUBJECTS = ['Mathematics', 'English', 'General Science', 'Social Studies', 'French', 'Literature'];
export const SENIOR_SUBJECTS = ['Mathematics', 'English', 'Biology', 'Chemistry', 'Physics', 'Economics'];
export const subjectsForGrade = (grade: number) => (grade <= 9 ? JUNIOR_SUBJECTS : SENIOR_SUBJECTS);

/** Default room name for a class section, used until the Vice Principal sets a room. */
export const roomFor = (grade: number, section: string) => `Room ${grade}${section}`;

/** A teacher's subject total under the default weights (10 / 10 / 20 / 60). */
export function teacherTotal(m: Omit<MarkRow, 'total'>): number | null {
  if (m.classwork == null || m.quizzes == null || m.midterm == null || m.final == null) return null;
  return Math.round(m.classwork * 0.1 + m.quizzes * 0.1 + m.midterm * 0.2 + m.final * 0.6);
}

/** Start of the academic year a date falls in (Liberian schools start in September). */
export const academicYearStart = (d = new Date()) => (d.getMonth() >= 6 ? d.getFullYear() : d.getFullYear() - 1);

export const DEFAULT_GRADING: GradingConfig = {
  version: 1,
  effectiveFrom: `${academicYearStart()}-09-01`,
  components: [
    { key: 'classwork', name: 'Classwork', weight: 10, maxMarks: 100 },
    { key: 'quizzes', name: 'Quizzes', weight: 10, maxMarks: 100 },
    { key: 'midterm', name: 'Midterm / Test', weight: 20, maxMarks: 100 },
    { key: 'final', name: 'Final examination', weight: 60, maxMarks: 100 },
  ],
  boundaries: [
    { min: 90, max: 100, letter: 'A', point: 4.0, remark: 'Excellent' },
    { min: 80, max: 89, letter: 'B', point: 3.0, remark: 'Very Good' },
    { min: 70, max: 79, letter: 'C', point: 2.0, remark: 'Good' },
    { min: 60, max: 69, letter: 'D', point: 1.0, remark: 'Below passing' },
    { min: 0, max: 59, letter: 'F', point: 0, remark: 'Fail' },
  ],
  averageMethod: 'simple',
  subjectWeights: {},
  atRiskBelow: 70,
  goodFrom: 80,
  passMark: 70,
};

export const DEFAULT_TEMPLATE: ReportTemplate = {
  title: 'Student Grade Sheet', schoolAddress: '', motto: '',
  showLetterGrade: true, showGradePoint: false, showPosition: true, showAttendance: true, showConduct: true,
  showTeacherRemark: true, showAcademicRemark: true, showPrincipalRemark: true, showSignatures: true, accent: '#1a2d54',
};

/** A new, empty school. Everything else is entered by the school's staff. */
export function buildEmptySchool(name = 'Your School'): SchoolState {
  const year = academicYearStart();
  const ay = `${year}/${year + 1}`;
  return {
    version: STORAGE_VERSION,
    mode: 'live',
    school: {
      name, address: '', phone: '', email: '', motto: '', currency: 'USD', timezone: 'Africa/Monrovia',
      academicYear: ay, currentPeriod: null, resultsPeriod: null,
      bank: { bank: '', accountName: '', accountNo: '', branch: '', swift: '' },
      parentTeacherMessaging: false,
      mobileMoney: [],
      paymentProvider: { name: 'Not connected', connected: false },
      classes: [],
    },
    schedule: { days: [...DAYS], blocks: DEFAULT_BLOCKS, status: 'draft' },
    accounts: [], bookRequests: [], tasks: [], submissions: [],
    students: [], staff: [], assignments: [], timetable: [], gradebooks: [], batches: [],
    grading: DEFAULT_GRADING, gradingHistory: [], template: DEFAULT_TEMPLATE,
    years: [{ id: `ay-${year}`, name: ay, start: `${year}-09-01`, end: `${year + 1}-07-15`, status: 'current', periods: [] }],
    calendar: [], exams: [], staffAttendance: [], substitutions: [], incidents: [], counseling: [],
    feeStructures: [], payments: [], concessions: [], expenses: [], budget: [], salaryRuns: [],
    books: [], loans: [], bookIssues: [],
    announcements: [], notifications: [], threads: [], staffReports: [], opsLog: [], applications: [], leadership: [],
    complaints: [], followUps: [], tenants: [], tickets: [], platformLog: [], backups: [],
  };
}
