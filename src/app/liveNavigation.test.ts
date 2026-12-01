import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isLivePageAllowed, liveNav } from './liveNavigation.ts';
import type { Access } from '../features/auth/access.ts';

const access = (accountType: Access['profile']['accountType'], permissions: string[]): Access => ({
  profile: { id: 'p', displayName: 'X', accountType, status: 'active' },
  roles: [], permissions, staffId: null, studentId: null, guardianId: null, linkedStudentIds: [], activeAcademicYearId: null, enabledModules: [],
});
const pages = (role: Parameters<typeof liveNav>[0], a: Access) => liveNav(role, a).map((n) => n.page);

test('school administrators see configuration and access pages', () => {
  const admin = access('staff', ['school.configure', 'users.manage', 'roles.manage', 'audit.view', 'academic_year.manage', 'staff.manage', 'retention.manage']);
  assert.deepEqual(pages('school_admin', admin), ['dashboard', 'staff', 'school-settings', 'academic-years', 'accounts', 'roles', 'audit', 'retention', 'account']);
  const withAcademics = access('staff', ['academic_structure.manage', 'teaching_assignment.manage']);
  assert.deepEqual(pages('academic_officer', withAcademics), ['dashboard', 'academic-structure', 'class-sections', 'teaching-assignments', 'account']);
  assert.deepEqual(pages('vice_principal', access('staff', ['teaching_assignment.manage'])), ['dashboard', 'teaching-assignments', 'account']);
  assert.equal(isLivePageAllowed('retention', 'principal', access('staff', ['audit.view'])), false);
});

test('teachers see their students but no administration', () => {
  const teacher = access('staff', ['attendance.record']);
  assert.deepEqual(pages('teacher', teacher), ['dashboard', 'students', 'account']);
  assert.equal(liveNav('teacher', teacher).find((n) => n.page === 'students')?.label, 'My Students');
  assert.equal(isLivePageAllowed('accounts', 'teacher', teacher), false);
  assert.equal(isLivePageAllowed('audit', 'teacher', teacher), false);
});

test('guardians and students get their own scoped labels', () => {
  assert.equal(liveNav('parent', access('guardian', [])).find((n) => n.page === 'students')?.label, 'My Children');
  assert.equal(liveNav('student', access('student', [])).find((n) => n.page === 'students')?.label, 'My Record');
  assert.equal(isLivePageAllowed('staff', 'student', access('student', [])), false);
});

test('pages follow permissions, not workspace names', () => {
  const principal = access('staff', ['audit.view', 'student.view_all']);
  assert.ok(pages('principal', principal).includes('audit'));
  assert.equal(liveNav('principal', principal).find((n) => n.page === 'students')?.label, 'Student Directory');
  assert.equal(isLivePageAllowed('unknown-page', 'principal', principal), false);
});
