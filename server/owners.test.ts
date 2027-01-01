import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  isOwnerEmail,
  isPrimaryOwnerEmail,
  ownerEmails,
  parseOwnerEmails,
  primaryOwnerEmail,
} from './owners.ts';

test('parseOwnerEmails trims, lowercases, dedupes', () => {
  assert.deepEqual(parseOwnerEmails(' A@Example.com, b@example.com ,a@example.COM,,'), [
    'a@example.com',
    'b@example.com',
  ]);
  assert.deepEqual(parseOwnerEmails(''), []);
  assert.deepEqual(parseOwnerEmails(undefined), []);
});

test('backward compatible: only OWNER_EMAIL set', () => {
  const env = { OWNER_EMAIL: 'Travis@Example.com' } as NodeJS.ProcessEnv;
  assert.equal(primaryOwnerEmail(env), 'travis@example.com');
  assert.deepEqual(ownerEmails(env), ['travis@example.com']);
  assert.equal(isOwnerEmail('travis@example.com', env), true);
  assert.equal(isOwnerEmail('other@example.com', env), false);
});

test('OWNER_EMAILS adds co-owners, primary stays first', () => {
  const env = {
    OWNER_EMAIL: 'travis@example.com',
    OWNER_EMAILS: 'co1@example.com, co2@example.com, travis@example.com',
  } as NodeJS.ProcessEnv;
  assert.deepEqual(ownerEmails(env), [
    'travis@example.com',
    'co1@example.com',
    'co2@example.com',
  ]);
  assert.equal(isOwnerEmail('CO1@example.com', env), true);
  assert.equal(isPrimaryOwnerEmail('co1@example.com', env), false);
  assert.equal(isPrimaryOwnerEmail('travis@example.com', env), true);
});

test('neither set falls back to historical default', () => {
  const env = {} as NodeJS.ProcessEnv;
  assert.equal(ownerEmails(env).length, 1);
  assert.equal(isPrimaryOwnerEmail(ownerEmails(env)[0], env), true);
});

test('empty/garbage email never matches', () => {
  const env = { OWNER_EMAIL: 'travis@example.com' } as NodeJS.ProcessEnv;
  assert.equal(isOwnerEmail('', env), false);
  assert.equal(isOwnerEmail(null, env), false);
  assert.equal(isOwnerEmail(undefined, env), false);
});
