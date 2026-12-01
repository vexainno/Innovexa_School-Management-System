import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toUserError, unwrap } from './errors.ts';

test('workflow errors keep their client-safe message and stable code', () => {
  assert.deepEqual(
    toUserError({ code: 'P0001', message: 'Only a planned year can be activated', hint: 'invalid_state' }),
    { code: 'invalid_state', message: 'Only a planned year can be activated' },
  );
});

test('edge function errors pass through', () => {
  assert.deepEqual(toUserError({ error: { code: 'invalid_code', message: 'The code is not valid.' } }),
    { code: 'invalid_code', message: 'The code is not valid.' });
});

test('permission, duplicate and validation errors are translated, internals are hidden', () => {
  assert.equal(toUserError({ code: '42501', message: 'permission denied for table students' }).code, 'forbidden');
  assert.doesNotMatch(toUserError({ code: '42501', message: 'permission denied for table students' }).message, /table/);
  assert.equal(toUserError({ code: '23505', message: 'duplicate key value violates unique constraint "x"' }).code, 'duplicate');
  assert.equal(toUserError({ code: '23514', message: 'new row violates check constraint' }).code, 'invalid');
  assert.equal(toUserError({ code: 'XX000', message: 'internal detail' }).message, 'Something went wrong. Please try again.');
});

test('network failures are explained', () => {
  assert.equal(toUserError(new TypeError('Failed to fetch')).code, 'network');
});

test('sign-in failures do not reveal which part was wrong', () => {
  assert.equal(toUserError({ message: 'Invalid login credentials', name: 'AuthApiError' }).message, 'The email or password is incorrect.');
});

test('unwrap returns data or throws the error', () => {
  assert.deepEqual(unwrap({ data: [1], error: null }), [1]);
  assert.throws(() => unwrap({ data: null, error: { code: '42501' } }));
});
