import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { importAttachments } from '../src/backend/attachments';
import { RoomDiscussionController } from '../src/backend/room-discussion';
import type { Store } from '../src/backend/store';
import type { RoomMessage, RoomState } from '../src/shared/types';

test('answer and interruption dialogs retain validated attachments, including file-only replies', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fountain-answer-'));
  try {
    const source = path.join(root, 'evidence.txt');
    await writeFile(source, 'Supporting evidence');
    const attachments = importAttachments(root, [source]);
    let state: RoomState = { active: false, mode: 'discuss', discussion: {
      id: 'discussion', phase: 'waiting_user', style: 'work', revision: 1, members: ['codex'],
      seen: {}, priority: [], lastSpoke: {}, calls: 0, limit: 10, allowance: 10, minutes: 0, deadline: 0,
      latestUserId: 'prior', noProgress: 0, reviewRequired: [],
      questions: [{ id: 'question', from: 'codex', to: 'user', text: 'Please attach evidence', messageId: 'asking' }],
    } };
    const messages: RoomMessage[] = [];
    const store = { dataDirectory: root, roomState: () => state, currentRoomThread: () => ({ id: 'thread' }),
      members: () => [{ id: 'codex', name: 'Codex', executor: 'codex' }], profile: () => ({ name: 'Owner' }),
      transaction: (fn: () => void) => fn(), get: () => undefined,
      put: (entity: string, _id: string, value: unknown) => { if (entity === 'room') state = value as RoomState; if (entity === 'room_messages') messages.push(value as RoomMessage); },
    } as unknown as Store;
    const controller = new RoomDiscussionController(store, { alive: () => true, busy: () => false, changed: () => {}, launch: () => {}, interrupt: async () => {}, turn: async () => ({ text: '' }) });
    assert.throws(() => controller.answerOwnerQuestion({ discussionId: 'discussion', questionId: 'question', attachments: [{ id: 'invalid', name: 'evidence.txt' }] }), /附件无效/);
    assert.equal(state.discussion!.questions[0].answeredBy, undefined);
    const result = controller.answerOwnerQuestion({ discussionId: 'discussion', questionId: 'question', attachments });
    assert.equal(state.discussion!.questions[0].answeredBy, result.messageId);
    assert.deepEqual(messages[0].attachments, attachments);
    assert.equal(messages[0].inReplyTo, 'asking');
    assert.ok(messages[0].text);
    assert.equal(state.discussion!.phase, 'talking');
    controller.interruptForOwner({ discussionId: 'discussion', memberId: 'codex', attachments });
    assert.deepEqual(messages[1].attachments, attachments);
    assert.deepEqual(state.discussion!.interruption?.pending, ['codex']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
