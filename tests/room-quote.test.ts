import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isVisibleQuote, quotedRoomContext, readRoomQuote } from '../src/backend/room-quote';
import type { Store } from '../src/backend/store';
import type { RoomMessage } from '../src/shared/types';

const quote: RoomMessage = {
  id: 'old-message', author: 'user', authorName: 'Owner', text: 'Original context',
  threadId: 'room-thread', at: '',
};
const store = { get: () => quote } as unknown as Pick<Store, 'get'>;

test('quotes are limited to saved visible messages in the requested topic', () => {
  assert.equal(readRoomQuote(store, 'room-thread', quote.id, true), quote);
  assert.equal(readRoomQuote(store, 'other-thread', quote.id), undefined);
  assert.throws(() => readRoomQuote(store, 'other-thread', quote.id, true));
  for (const change of [{ system: true }, { contextOnly: true }, { discussionControl: true }, { status: 'speaking' }]) {
    assert.equal(isVisibleQuote({ ...quote, ...change } as RoomMessage, 'room-thread'), false);
  }
});

test('a direct prompt gets bounded quote text even with no prior model history', () => {
  assert.equal(quotedRoomContext(), '');
  const source = { ...quote, text: 'x'.repeat(13000) };
  const encoded = quotedRoomContext(source).trim().split('\n').at(-1)!;
  assert.equal(JSON.parse(encoded).text.length, 12000);
  assert.match(quotedRoomContext(quote), /Original context/);
});
