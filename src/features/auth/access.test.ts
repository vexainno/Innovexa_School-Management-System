import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasPermission, parseAccess, workspacesFor } from './access.ts';

const payload = {
  profile: { id: 'p1', display_name: 'Dev Principal', account_type: 'staff', status: 'active' },
  roles: [{ key: 'teacher', name: 'Teacher', expires_at: null }, { key: 'principal', name: 'Principal', expires_at: null }, { key: 'exam_board', name: 'Exam board' }],
  permissions: ['gradebook.approve', 'student.view_all'],
  staff_id: 's1', student_id: null, guardian_id: null,
  linked_student_ids: [], active_academic_year_id: 'y1', enabled_modules: ['students'],
};

test('parses the get_my_access payload', () => {
  const a = parseAccess(payload);
  assert.equal(a.profile.displayName, 'Dev Principal');
  assert.equal(a.staffId, 's1');
  assert.equal(a.studentId, null);
  assert.deepEqual(a.permissions, ['gradebook.approve', 'student.view_all']);
});

test('rejects malformed payloads', () => {
  assert.throws(() => parseAccess(null));
  assert.throws(() => parseAccess({ profile: { id: 'x', account_type: 'admin', status: 'active' } }));
  assert.throws(() => parseAccess({ profile: { id: 'x', account_type: 'staff', status: 'weird' } }));
});

test('multi-role users land in the most senior workspace; custom roles open none', () => {
  assert.deepEqual(workspacesFor(parseAccess(payload)), ['principal', 'teacher']);
  assert.deepEqual(workspacesFor(parseAccess({ ...payload, roles: [{ key: 'exam_board' }] })), []);
  assert.deepEqual(workspacesFor(parseAccess({ ...payload, roles: [{ key: 'parent' }] })), ['parent']);
});

test('permissions require an active account', () => {
  const a = parseAccess(payload);
  assert.equal(hasPermission(a, 'gradebook.approve'), true);
  assert.equal(hasPermission(a, 'finance.manage'), false);
  assert.equal(hasPermission({ ...a, profile: { ...a.profile, status: 'disabled' } }, 'gradebook.approve'), false);
  assert.equal(hasPermission(null, 'gradebook.approve'), false);
});

test('a login not issued by the school parses as unassigned and gets nothing', () => {
  const a = parseAccess({ ...payload, profile: { id: 'x', display_name: 'New user', account_type: 'unassigned', status: 'invited' }, roles: [], permissions: [] });
  assert.equal(a.profile.accountType, 'unassigned');
  assert.deepEqual(workspacesFor(a), []);
  assert.equal(hasPermission(a, 'student.view_all'), false);
});
