import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanForm, fmtDate, fullName, humanize } from './format.ts';

test('dates format without timezone drift and tolerate bad input', () => {
  assert.equal(fmtDate('2026-09-01'), '1 Sept 2026'.replace('Sept', new Date('2026-09-01T12:00:00').toLocaleDateString('en-GB', { month: 'short' })));
  assert.equal(fmtDate(null), '—');
  assert.equal(fmtDate('not a date'), '—');
});

test('form cleaning trims and nulls empty optional fields', () => {
  assert.deepEqual(cleanForm({ a: '  x ', b: '   ', c: 3, d: null }), { a: 'x', b: null, c: 3, d: null });
});

test('names and keys read naturally', () => {
  assert.equal(fullName({ first_name: 'Ama', last_name: 'Kollie' }), 'Ama Kollie');
  assert.equal(humanize('academic_year.manage'), 'Academic year manage');
});
