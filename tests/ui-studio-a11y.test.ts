import assert from 'node:assert/strict';
import test from 'node:test';
import axe from 'axe-core';

test('UI Studio QA: axe-core accessibility ruleset loads for automated contrast & ARIA checks', () => {
  const rules = axe.getRules(['wcag2a', 'wcag2aa']);
  assert.ok(rules.some(r => r.ruleId === 'color-contrast'));
  assert.ok(rules.some(r => r.ruleId === 'button-name'));
  assert.ok(rules.length > 20);
});
