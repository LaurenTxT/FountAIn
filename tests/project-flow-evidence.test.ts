import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindFlowEvidence } from '../src/backend/project-flow-evidence';
import { assessReview, commandEvidenceProblem } from '../src/shared/project-flow-review';
import type { Evidence, ReviewPayload } from '../src/shared/project-flow';
import type { TimelineEvent } from '../src/shared/types';

const header = "python -I - <<'EOF'";
function invocation(id: string, output: string, exitCode = 0): TimelineEvent[] {
  const base = { runId: 'review', sessionId: 'session', provider: 'claude', kind: 'tool', fidelity: 'native', at: '', text: '' } as const;
  return [
    { ...base, id: id + '-start', data: { id, type: 'tool_use', input: { command: header + "\nopen('" + output + "', 'w')\nEOF" } } },
    { ...base, id: id + '-end', data: { tool_use_id: id, type: 'tool_result', exitCode } },
  ];
}
const evidence = (command: string, eventIds: string[] = []): Evidence =>
  ({ kind: 'command', command, description: 'link check', result: 'done', exitCode: 0, eventIds, source: 'reported' });

test('review binds summarized scripts to uniquely identified native completion events', () => {
  const events = [...invocation('a', 'report2.txt'), ...invocation('b', 'report3.txt')];
  const results = bindFlowEvidence([
    evidence(header + ' （输出 report2.txt）'),
    evidence(header + ' (输出 report3.txt)'),
    evidence(header, ['b-end']),
    evidence(header),
  ], events, ['review']);
  assert.deepEqual(results.map(result => result.eventIds), [['a-end'], ['b-end'], ['b-end'], []]);
  assert.equal(results[3].source, 'reported');
  assert.equal(bindFlowEvidence([evidence(header, ['a-end'])], events, ['another-run'])[0].source, 'reported');
});

test('ambiguous, unfinished and failed executions cannot pass a summarized command check', () => {
  const claim = evidence(header + ' （输出 report.txt）');
  assert.equal(bindFlowEvidence([claim], [...invocation('a', 'report.txt'), ...invocation('b', 'report.txt')], ['review'])[0].source, 'reported');
  assert.equal(bindFlowEvidence([claim], invocation('a', 'report.txt').slice(0, 1), ['review'])[0].source, 'reported');
  const failed = bindFlowEvidence([claim], invocation('a', 'report.txt', 1), ['review'])[0];
  assert.equal(commandEvidenceProblem(failed), 'exit-code-mismatch');
});


test('script evidence can refer to the final command of a native tool call', () => {
  const [start, done] = invocation('a', 'report.txt');
  const command = `cd "$TEMP" && cat > check.py <<'EOF'\nprint("ok")\nEOF\npython -I check.py`;
  const native = { ...start, data: { id: 'a', type: 'tool_use', input: { command } } };
  const claim = evidence('python -I check.py（脚本：检查链接）');
  const linked = bindFlowEvidence([claim], [native, done], ['review'])[0];
  assert.deepEqual(linked.eventIds, ['a-end']);
  assert.equal(commandEvidenceProblem(linked), undefined);
  assert.equal(bindFlowEvidence([claim], [native], ['review'])[0].source, 'reported');
  assert.equal(bindFlowEvidence([evidence('python -I other.py（脚本：检查链接）')], [native, done], ['review'])[0].source, 'reported');
});

test('a real receipt links across provider field names and cannot be swapped for another invocation', () => {
  const [start, end] = invocation('a', 'report.txt');
  const acpStart = { ...start, data: { itemId: 'a', args: { CommandLine: 'python check.py' }, status: 'running' } };
  const acpEnd = { ...end, data: { toolCallId: 'a', status: 'completed', rawOutput: { exit_code: 0 } } };
  const result = bindFlowEvidence([
    evidence('核对 Markdown 文档链接', ['a-end']),
    evidence('python other.py', ['a-end']),
    evidence('核对 Markdown 文档链接'),
  ], [acpStart, acpEnd], ['review']);
  assert.deepEqual(result.map(item => item.source), ['observed', 'reported', 'reported']);
  assert.equal(result[0].observedExitCode, 0);
  const failed = { ...acpEnd, id: 'failed-end', data: { ...acpEnd.data, status: 'failed', rawOutput: { exit_code: 1 } } };
  const [selectedFailure] = bindFlowEvidence([evidence('python check.py', ['failed-end'])], [acpStart, acpEnd, failed], ['review']);
  assert.equal(commandEvidenceProblem(selectedFailure), 'exit-code-mismatch');
});

test('an abbreviated supporting command does not block complete review with independent evidence', () => {
  const [observed] = bindFlowEvidence([evidence(header + ' （输出 report.txt）')], invocation('a', 'report.txt'), ['review']);
  const summary = evidence('python -c "check remaining links"');
  const observation: Evidence = {
    kind: 'inspection', description: 'index.md lines 4–8', result: 'Checked the three linked documents',
    eventIds: [], source: 'reported',
  };
  const payload: ReviewPayload = {
    verdict: 'pass', verificationComplete: true, findings: [],
    criteriaResults: [{ criterion: 'Index links open', verified: true, evidence: 'Opened all three linked documents' }],
    evidence: [observed, summary, observation],
  };
  assert.equal(assessReview(payload, ['Index links open']).outcome, 'pass');
  assert.equal(summary.source, 'reported');
  assert.equal(assessReview({ ...payload, evidence: [summary, observation] }, ['Index links open']).outcome, 'inconclusive');
  assert.equal(assessReview({ ...payload, criteriaResults: [] }, ['Index links open']).outcome, 'inconclusive');
  const failed = { ...observed, observedExitCode: 1, executionStatus: 'failed' as const };
  assert.equal(assessReview({ ...payload, evidence: [...payload.evidence, failed] }, ['Index links open']).outcome, 'inconclusive');
});
