import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RoomDiscussionController } from '../src/backend/room-discussion';
import type { Store } from '../src/backend/store';
import { parseDiscussionReply, type DiscussionReply, type RoomDiscussion } from '../src/shared/discussion';
import type { RoomState } from '../src/shared/types';

function setup(method: 'meeting' | 'sdd') {
  let state = {
    mode: 'discuss', active: false,
    discussion: {
      id: 'chat', style: 'chat', phase: 'waiting_user', revision: 7,
      members: ['speaker'], seen: {}, lastSpoke: {}, priority: [], questions: [],
      reviewRequired: [], calls: 3, speechCalls: 3, allowance: 0, limit: 0,
      noProgress: 0, latestUserId: 'question', minutes: 0, deadline: 0,
      meetingSuggestion: { messageId: 'suggestion', memberId: 'speaker', topic: 'Review the design', method },
    },
  } satisfies RoomState;
  const launched: (() => Promise<void>)[] = [];
  const store = {
    currentRoomThread: () => ({ id: 'thread' }),
    profile: () => ({ name: 'Owner' }),
    roomState: () => state,
    transaction: (commit: () => void) => commit(),
    put: (entity: string, _id: string, value: typeof state) => { if (entity === 'room') state = value; },
  } as unknown as Store;
  const controller = new RoomDiscussionController(store, {
    casualRoom: true, casualSdd: true, alive: () => true, busy: () => false, changed: () => {},
    launch: run => launched.push(run), interrupt: async () => {},
    turn: async () => { throw new Error('Unexpected model call before meeting approval'); },
  });
  return { controller, state: () => state as RoomState, launched };
}

test('a chat suggestion cannot switch modes or dispatch until the owner approves', () => {
  const { controller, state, launched } = setup('meeting');
  assert.throws(() => controller.reviewMeetingSuggestion({ discussionId: 'chat', messageId: 'old', approve: true }));
  assert.equal(state().discussion?.style, 'chat');
  assert.equal(launched.length, 0);
  assert.equal(controller.reviewMeetingSuggestion({ discussionId: 'chat', messageId: 'suggestion', approve: true }).method, 'meeting');
  assert.equal(state().discussion?.style, 'work');
  assert.equal(state().discussion?.meetingSuggestion, undefined);
  assert.equal(launched.length, 1);
  assert.throws(() => controller.reviewMeetingSuggestion({ discussionId: 'chat', messageId: 'suggestion', approve: true }));
});

test('declining preserves chat and SDD approval opens the workflow without calling a model', () => {
  const declined = setup('sdd');
  declined.controller.reviewMeetingSuggestion({ discussionId: 'chat', messageId: 'suggestion', approve: false });
  assert.equal(declined.state().discussion?.style, 'chat');
  assert.equal(declined.state().discussion?.meetingSuggestion, undefined);
  assert.equal(declined.launched.length, 0);

  const approved = setup('sdd');
  const result = approved.controller.reviewMeetingSuggestion({ discussionId: 'chat', messageId: 'suggestion', approve: true });
  assert.equal(result.method, 'sdd');
  assert.equal(approved.state().discussion?.style, 'work');
  assert.equal(approved.state().discussion?.phase, 'waiting_user');
  assert.equal(approved.launched.length, 0);
});

test('casual validation keeps a suggestion and turns a blocking question into conversation', () => {
  const { controller, state } = setup('sdd');
  const current = { ...state().discussion!, phase: 'talking' as const, meetingSuggestion: undefined };
  const validate = (controller as unknown as { validate(reply: DiscussionReply, d: RoomDiscussion, author: string, caughtUp: boolean): void }).validate.bind(controller);
  const suggestion = parseDiscussionReply(JSON.stringify({ version: 1, revision: 7, turn: 'turn',
    action: 'speak', body: 'We can compare options later.', proposeKickoff: { topic: 'Compare options', method: 'sdd' }}), 'turn', 7);
  validate(suggestion, current, 'speaker', true);
  assert.equal(suggestion.proposeKickoff?.method, 'sdd');
  const ordinaryQuestion: DiscussionReply = {
    version: 1, revision: 7, turn: 'turn', action: 'ask_user', body: 'Any thoughts?',
    questions: [{ to: 'user', text: 'Any thoughts?' }],
  };
  validate(ordinaryQuestion, current, 'speaker', true);
  assert.equal(ordinaryQuestion.action, 'speak');
  assert.equal(ordinaryQuestion.questions, undefined);
});

test('casual chat winds down only after two repeated remarks about the same unresolved point', () => {
  const { controller, state } = setup('meeting');
  const updateStall = (controller as unknown as {
    updateCasualStall(d: RoomDiscussion, topic?: string): RoomDiscussion;
  }).updateCasualStall.bind(controller);
  const talking = { ...state().discussion!, phase: 'talking' as const };
  const first = updateStall(talking, 'Evidence missing');
  assert.equal(first.phase, 'talking');
  assert.equal(updateStall(first, 'A different issue').phase, 'talking');
  assert.equal(updateStall(first).casualStall, undefined);
  assert.equal(updateStall(first, ' evidence missing. ').phase, 'idle');
});
