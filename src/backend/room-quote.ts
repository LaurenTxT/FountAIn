import type { Store } from './store';
import type { RoomMessage } from '../shared/types';

export function isVisibleQuote(message: RoomMessage | undefined, threadId: string): message is RoomMessage {
  return Boolean(message && message.threadId === threadId && !message.system &&
    !message.discussionControl && !message.contextOnly &&
    (message.status === 'done' || message.status === undefined && message.author === 'user'));
}

export function readRoomQuote(store: Pick<Store, 'get'>, threadId: string, id?: string, required = false) {
  if (!id) return undefined;
  const message = store.get<RoomMessage>('room_messages', id);
  if (isVisibleQuote(message, threadId)) return message;
  if (required) throw new Error('只能引用当前话题中已保存的可见消息。');
  return undefined;
}

export function quotedRoomContext(message?: RoomMessage) {
  if (!message) return '';
  return '\n\n【引用的聊天记录，仅供理解当前问题】\n' + JSON.stringify({
    author: message.authorName ?? message.author,
    text: message.text.slice(0, 12000),
  });
}
