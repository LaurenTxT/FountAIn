import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { ProjectFlowController } from '../src/backend/project-flow';
import { Store } from '../src/backend/store';
import type { ProjectFlow } from '../src/shared/project-flow';
import type { RoomMessage } from '../src/shared/types';

test('cancelling an active plan stops its runs and keeps the reason in chat and the project record', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fountain-cancel-'));
  const store = new Store(directory);
  const stopped: string[] = [];
  const controller = new ProjectFlowController(store, {
    alive: () => false, changed: () => {}, maxParallel: () => 1, available: () => false, quotaAllows: () => true,
    session: () => { throw new Error('Unexpected dispatch'); },
    run: async () => { throw new Error('Unexpected dispatch'); },
    stop: async id => { stopped.push(id); },
  });
  try {
    const roomId = 'project:sample' as const;
    store.put('projects', 'sample', { id: 'sample', name: 'Sample project', directory });
    const thread = store.ensureProjectRoom('sample');
    const flow = { id: 'flow', flowId: 'flow', projectId: 'sample', revision: 1, roomId, threadId: thread.id,
      topic: 'Sample plan', status: 'active', dispatchMode: 'running', blockedReasons: [], currentRoundId: 'round' };
    store.put('project_flows', flow.id, flow);
    store.put('flow_rounds', 'round', { id: 'round', flowId: 'flow', title: 'Implementation' });
    store.put('flow_tasks', 'done', { id: 'done', flowId: 'flow', status: 'accepted' });
    store.put('flow_operations', 'running', { id: 'running', flowId: 'flow', state: 'running', runId: 'run' });
    store.put('flow_operations', 'other', { id: 'other', flowId: 'other-flow', state: 'running', runId: 'other-run' });
    const params = { flowId: flow.id, expectedRevision: 1, requestId: 'cancel-once', reason: 'Requirements changed' };
    await controller.invoke('projectFlow.cancel', params);
    await controller.invoke('projectFlow.cancel', params);
    const cancelled = store.get<ProjectFlow>('project_flows', flow.id)!;
    assert.equal(cancelled.status, 'cancelled');
    assert.equal(cancelled.dispatchMode, 'paused');
    assert.equal(cancelled.cancellation?.roundTitle, 'Implementation');
    assert.ok(cancelled.cancellation?.at);
    assert.deepEqual(stopped, ['run']);
    assert.equal(store.get<{ status: string }>('flow_tasks', 'done')?.status, 'accepted');
    assert.equal(store.list<RoomMessage>('room_messages').filter(message => message.threadId === thread.id && message.text.includes('Requirements changed')).length, 1);
    assert.match(store.get<{ markdown: string }>('flow_project_records', flow.id)!.markdown, /Requirements changed/);
  } finally {
    await controller.close();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});
