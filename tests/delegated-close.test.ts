import assert from 'node:assert/strict';
import test from 'node:test';
import { detectDelegatedClose } from '../src/shared/discussion';

test('detectDelegatedClose matches delegated plan drafting across any single member', () => {
  const res = detectDelegatedClose(
    '@Claude 你们先讨论着，然后最后根据讨论内容收口一个方案出来，由你起草',
    ['claude'],
    ['claude', 'gemini', 'chatgpt', 'deepseek'],
  );
  assert.ok(res);
  assert.equal(res.leadId, 'claude');
  assert.equal(res.deliverable, 'plan');
  assert.equal(res.label, '收口方案');
  assert.equal(res.stage, 'lead_open');
});

test('detectDelegatedClose generalizes to minutes, decision, and summary deliverables', () => {
  const minutes = detectDelegatedClose(
    '@Gemini 大家先讨论一下，最后你来整理纪要',
    ['gemini'],
    ['gemini', 'claude'],
  );
  assert.equal(minutes?.deliverable, 'minutes');
  assert.equal(minutes?.leadId, 'gemini');

  const decision = detectDelegatedClose(
    '@ChatGPT 拉大家一起商量一下，最后由你拍板',
    ['chatgpt'],
    ['chatgpt', 'deepseek'],
  );
  assert.equal(decision?.deliverable, 'decision');

  const summary = detectDelegatedClose(
    '@DeepSeek 你们先讨论完，然后由你汇总收口',
    ['deepseek'],
    ['deepseek', 'claude'],
  );
  assert.equal(summary?.deliverable, 'summary');
});

test('detectDelegatedClose ignores non-delegated, single-member, or multi-mention messages', () => {
  assert.equal(
    detectDelegatedClose('@Claude 帮我写个方案', ['claude'], ['claude', 'gemini']),
    undefined,
  );
  assert.equal(
    detectDelegatedClose('@Claude 你们先讨论着，最后收口方案', ['claude'], ['claude']),
    undefined,
  );
  assert.equal(
    detectDelegatedClose('@Claude @Gemini 你们先讨论着，最后收口方案', ['claude', 'gemini'], ['claude', 'gemini']),
    undefined,
  );
});
