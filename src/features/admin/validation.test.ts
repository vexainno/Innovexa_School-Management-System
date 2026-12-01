import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  confirmsCount, parseRetentionPolicy, passwordProblem, validateCatalogItem, validateDateRange, validateProfile, validateSection, validateStaff, validateTermInYear,
} from './validation.ts';

test('school profile requires a name and ISO codes', () => {
  const ok = { name: 'School', currency_code: 'USD', country_code: 'LR', email: 'office@school.org' };
  assert.equal(validateProfile(ok), null);
  assert.match(validateProfile({ ...ok, name: ' ' })!, /name/);
  assert.match(validateProfile({ ...ok, currency_code: 'US' })!, /Currency/);
  assert.match(validateProfile({ ...ok, country_code: 'LBR' })!, /Country/);
  assert.match(validateProfile({ ...ok, email: 'nope' })!, /email/);
});

test('date ranges must be complete and ordered', () => {
  assert.equal(validateDateRange({ name: 'Y', starts_on: '2026-09-01', ends_on: '2027-07-15' }), null);
  assert.ok(validateDateRange({ name: 'Y', starts_on: '2026-09-01', ends_on: '2026-09-01' }));
  assert.ok(validateDateRange({ name: 'Y', starts_on: '', ends_on: '2027-01-01' }));
  assert.ok(validateDateRange({ name: '', starts_on: '2026-09-01', ends_on: '2027-01-01' }));
});

test('terms must fall inside their year', () => {
  const year = { name: '2026/2027', starts_on: '2026-09-01', ends_on: '2027-07-15' };
  assert.equal(validateTermInYear({ name: 'T1', starts_on: '2026-09-01', ends_on: '2026-12-20' }, year), null);
  assert.match(validateTermInYear({ name: 'T1', starts_on: '2026-08-01', ends_on: '2026-12-20' }, year)!, /within/);
});

test('staff records need a number and a name', () => {
  assert.equal(validateStaff({ staff_no: 'S1', first_name: 'A', last_name: 'B', email: null }), null);
  assert.ok(validateStaff({ staff_no: '', first_name: 'A', last_name: 'B', email: null }));
  assert.ok(validateStaff({ staff_no: 'S1', first_name: 'A', last_name: '', email: null }));
  assert.ok(validateStaff({ staff_no: 'S1', first_name: 'A', last_name: 'B', email: 'bad' }));
});

test('passwords follow the live rules (10+, letters and digits, confirmed)', () => {
  assert.equal(passwordProblem('Abcdefgh12', 'Abcdefgh12', true), null);
  assert.match(passwordProblem('Abcdefg12', 'Abcdefg12', true)!, /10/);
  assert.equal(passwordProblem('Abcdefg12', 'Abcdefg12', false), null);
  assert.match(passwordProblem('abcdefghijk', 'abcdefghijk', true)!, /number/);
  assert.match(passwordProblem('Abcdefgh12', 'Abcdefgh13', true)!, /match/);
});


test('retention periods are whole months between 1 and 1200 and need a basis', () => {
  assert.deepEqual(parseRetentionPolicy('', ''), { months: null, error: null });
  assert.deepEqual(parseRetentionPolicy('84', 'School records policy 2026, s.4'), { months: 84, error: null });
  assert.match(parseRetentionPolicy('84', ' ').error!, /basis/);
  assert.match(parseRetentionPolicy('0', 'x').error!, /between/);
  assert.match(parseRetentionPolicy('1201', 'x').error!, /between/);
  assert.match(parseRetentionPolicy('7.5', 'x').error!, /whole number/);
  assert.match(parseRetentionPolicy('-3', 'x').error!, /whole number/);
});

test('a run is confirmed only by the exact previewed count', () => {
  assert.equal(confirmsCount('3', 3), true);
  assert.equal(confirmsCount(' 3 ', 3), true);
  assert.equal(confirmsCount('4', 3), false);
  assert.equal(confirmsCount('', 0), false);
  assert.equal(confirmsCount('three', 3), false);
});

test('catalogue items need a code and name; grade order and room capacity are whole numbers', () => {
  assert.equal(validateCatalogItem('subjects', { code: 'MATH', name: 'Mathematics' }), null);
  assert.match(validateCatalogItem('subjects', { code: ' ', name: 'Mathematics' })!, /code/);
  assert.match(validateCatalogItem('subjects', { code: 'X'.repeat(21), name: 'M' })!, /20 characters/);
  assert.equal(validateCatalogItem('grade_levels', { code: 'G1', name: 'Grade 1', sort_order: '3' }), null);
  assert.match(validateCatalogItem('grade_levels', { code: 'G1', name: 'Grade 1', sort_order: 'first' })!, /Order/);
  assert.equal(validateCatalogItem('rooms', { code: 'R1', name: 'Room 1', capacity: '' }), null);
  assert.match(validateCatalogItem('rooms', { code: 'R1', name: 'Room 1', capacity: '0' })!, /Capacity/);
});

test('sections need a grade and a name', () => {
  assert.equal(validateSection({ grade_level_id: 'g', name: 'A', capacity: '' }), null);
  assert.match(validateSection({ grade_level_id: '', name: 'A', capacity: '' })!, /grade/);
  assert.match(validateSection({ grade_level_id: 'g', name: ' ', capacity: '' })!, /section name/);
  assert.match(validateSection({ grade_level_id: 'g', name: 'A', capacity: '-2' })!, /Capacity/);
});
