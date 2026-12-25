import assert from 'node:assert/strict';
import { test } from 'node:test';
import { claudeLane, claudeRoute } from '../src/backend/adapters/claude-routing';

test('Claude channels follow the actual room mode and formal operations', () => {
  const project = 'project:test';
  assert.equal(claudeLane('global', false), 'daily');
  assert.equal(claudeLane(project, false, 'room-mention'), 'daily');
  assert.equal(claudeLane(project, true, 'room-summary'), 'daily');
  assert.equal(claudeLane(project, true), 'work');
  assert.equal(claudeLane('roundtable:test', false), 'work');
  assert.equal(claudeLane(project, false, undefined, true), 'work');
  for (const purpose of ['flow-review', 'flow-task', 'flow-plan', 'flow-integration', 'room-minutes']) {
    assert.equal(claudeLane(project, false, purpose), 'work');
  }
  assert.equal(claudeRoute({FOUNTAIN_CLAUDE_AUTH_MODE:'subscription'}, 'daily'), undefined);
});
