import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeOwnerPlanChoice, planLabelFor } from './growth.ts';

test('owner plan choices include Alpha Pro and Operator', () => {
  assert.deepEqual(normalizeOwnerPlanChoice('free'), {
    choice: 'free', plan: 'free', tier: null, planLabel: 'Free',
  });
  assert.deepEqual(normalizeOwnerPlanChoice('pro'), {
    choice: 'pro', plan: 'premium', tier: 'pro', planLabel: 'Alpha Pro',
  });
  assert.deepEqual(normalizeOwnerPlanChoice('operator'), {
    choice: 'operator', plan: 'premium', tier: 'operator', planLabel: 'Operator',
  });
  assert.deepEqual(normalizeOwnerPlanChoice('owner'), {
    choice: 'owner', plan: 'owner', tier: 'owner', planLabel: 'Owner',
  });
});

test('legacy premium manual grant maps to Alpha Pro', () => {
  assert.equal(normalizeOwnerPlanChoice('premium')?.planLabel, 'Alpha Pro');
  assert.equal(normalizeOwnerPlanChoice('bogus'), null);
  assert.equal(planLabelFor('premium', 'operator'), 'Operator');
  assert.equal(planLabelFor('premium', null), 'Alpha Pro');
});
