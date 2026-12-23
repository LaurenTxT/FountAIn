import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCoordinatorPlanPrompt,
  buildSynthesisPrompt,
  buildWorkerPrompt,
  parseSwarmPlan,
} from '../src/backend/swarm';

const MEMBERS = [
  { id: 'gemini', name: 'Gemini' },
  { id: 'claude', name: 'Claude' },
  { id: 'codex', name: 'ChatGPT' },
  { id: 'dsh', name: 'DeepSeek' },
];

test('parseSwarmPlan parses fenced JSON and deduplicates members', () => {
  const raw = '```json\n{"workers":[{"memberId":"gemini","role":"资料核对","task":"核对 Lec 1"},{"memberId":"claude","role":"主稿整理","task":"整理笔记"},{"memberId":"gemini","role":"重复","task":"ignored"}]}\n```';
  const plan = parseSwarmPlan(raw, MEMBERS, '复习 Lec 1');
  assert.equal(plan.length, 2);
  assert.equal(plan[0].memberId, 'gemini');
  assert.equal(plan[0].role, '资料核对');
  assert.equal(plan[1].memberId, 'claude');
});

test('parseSwarmPlan falls back cleanly when coordinator returns plain text', () => {
  const plan = parseSwarmPlan('这里是一些非 JSON 文本', MEMBERS, '分析自动机边界');
  assert.equal(plan.length, 4);
  assert.deepEqual(plan.map(p => p.memberId), ['gemini', 'claude', 'codex', 'dsh']);
});

test('swarm prompt builders include goal, sibling boundaries, and worker outputs', () => {
  const planPrompt = buildCoordinatorPlanPrompt('优化算法', MEMBERS[1], MEMBERS);
  assert.match(planPrompt, /优化算法/);
  assert.match(planPrompt, /gemini/);

  const wPrompt = buildWorkerPrompt(
    '优化算法',
    { memberId: 'dsh', memberName: 'DeepSeek', role: '复杂度证明', task: '证明下界' },
    'Claude',
    [
      { memberId: 'dsh', memberName: 'DeepSeek', role: '复杂度证明', task: '证明下界' },
      { memberId: 'codex', memberName: 'ChatGPT', role: '边界测试', task: '写测试' },
    ],
  );
  assert.match(wPrompt, /证明下界/);
  assert.match(wPrompt, /ChatGPT/);

  const sPrompt = buildSynthesisPrompt('优化算法', 'Claude', [
    { memberName: 'DeepSeek', role: '复杂度证明', status: 'done', text: 'O(n log n)' },
  ]);
  assert.match(sPrompt, /O\(n log n\)/);
});
