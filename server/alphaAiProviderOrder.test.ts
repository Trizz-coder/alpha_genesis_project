import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alphaAiProviderOrder, isFreeAlphaAiModel } from './alphaAiProviderOrder.ts';

const both = { configuredId: 'openrouter', hasConfiguredKey: true, hasGeminiKey: true };

test('free router keeps Gemini primary, OpenRouter fallback', () => {
  assert.deepEqual(alphaAiProviderOrder({ ...both, model: 'openrouter/free' }), ['gemini', 'openrouter']);
});

test(':free model keeps Gemini primary', () => {
  assert.deepEqual(alphaAiProviderOrder({ ...both, model: 'google/gemma-4-31b-it:free' }), ['gemini', 'openrouter']);
});

test('paid DeepSeek makes OpenRouter primary, Gemini fallback', () => {
  assert.deepEqual(
    alphaAiProviderOrder({ ...both, model: 'deepseek/deepseek-v4-flash' }),
    ['openrouter', 'gemini'],
  );
});

test('paid model without configured key falls back to Gemini only', () => {
  assert.deepEqual(
    alphaAiProviderOrder({ ...both, hasConfiguredKey: false, model: 'deepseek/deepseek-v4-flash' }),
    ['gemini'],
  );
});

test('paid model without Gemini is OpenRouter only', () => {
  assert.deepEqual(
    alphaAiProviderOrder({ ...both, hasGeminiKey: false, model: 'deepseek/deepseek-v4-flash' }),
    ['openrouter'],
  );
});

test('isFreeAlphaAiModel', () => {
  assert.equal(isFreeAlphaAiModel('openrouter/free'), true);
  assert.equal(isFreeAlphaAiModel('x/y:free'), true);
  assert.equal(isFreeAlphaAiModel('deepseek/deepseek-v4-flash'), false);
});
