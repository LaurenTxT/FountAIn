import assert from 'node:assert/strict';
import { test } from 'node:test';
import { documentDirty, documentWorkspaceReducer as reduce, initialDocumentWorkspace } from '../src/renderer/document-workspace-state';

test('multiple file tabs deduplicate and preserve drafts across switches and split views', () => {
  let state = reduce(initialDocumentWorkspace(), { type: 'open', targets: ['src/main.py', './notes.md'] });
  state = reduce(state, { type: 'loaded', id: 'src/main.py', preview: { relativePath: 'src/main.py', openable: false, directory: false, document: { content: 'original', language: 'python', truncated: false } } });
  state = reduce(state, { type: 'draft', id: 'src/main.py', draft: 'unsaved' });
  state = reduce(state, { type: 'open', targets: ['src\\main.py'], edit: true });
  assert.equal(state.groups[0].tabs.length, 2);
  assert.equal(state.groups[0].active, 'src/main.py');
  state = reduce(state, { type: 'split', group: 1, direction: 'columns' });
  assert.deepEqual(state.groups[1].tabs, ['src/main.py']);
  assert.equal(state.documents['src/main.py'].draft, 'unsaved');
  state = reduce(state, { type: 'close', group: 2, id: 'src/main.py' });
  assert.equal(state.documents['src/main.py'].draft, 'unsaved');
  assert.equal(documentDirty(state.documents['src/main.py']), true);
  state = reduce(state, { type: 'saved', id: 'src/main.py', content: 'earlier save' });
  assert.equal(state.documents['src/main.py'].draft, 'unsaved');
  assert.equal(documentDirty(state.documents['src/main.py']), true);
  state = reduce(state, { type: 'saved', id: 'src/main.py', content: 'unsaved' });
  assert.equal(documentDirty(state.documents['src/main.py']), false);
});

test('tabs reorder, move between groups and merge without losing buffers', () => {
  let state = reduce(initialDocumentWorkspace(), { type: 'open', targets: ['a.py', 'b.py', 'c.py'] });
  state = reduce(state, { type: 'move', source: 1, group: 1, id: 'c.py', before: 'a.py' });
  assert.deepEqual(state.groups[0].tabs, ['c.py', 'a.py', 'b.py']);
  assert.equal(reduce(state, { type: 'move', source: 1, group: 1, id: 'c.py', before: 'c.py' }), state);
  state = reduce(state, { type: 'split', group: 1, direction: 'rows' });
  state = reduce(state, { type: 'move', source: 1, group: 2, id: 'a.py' });
  assert.equal(state.activeGroup, 2);
  assert.deepEqual(state.groups[1].tabs, ['c.py', 'a.py']);
  state = reduce(state, { type: 'merge' });
  assert.equal(state.groups.length, 1);
  assert.equal(new Set(state.groups[0].tabs).size, 3);
  assert.equal(Object.keys(state.documents).length, 3);
  state = reduce(state, { type: 'close', group: 1, id: 'a.py' });
  assert.equal(state.documents['a.py'], undefined);
  assert.equal(state.groups[0].active, 'b.py');
  assert.equal(reduce(state, { type: 'loaded', id: 'a.py', preview: { relativePath: 'a.py', openable: false, directory: false } }), state);
});

test('a chat file link and a tree path share one buffer after resolving the same file', () => {
  let state = reduce(initialDocumentWorkspace(), { type: 'open', targets: ['src/main.py'] });
  const preview = { relativePath: 'src/main.py', openable: false, directory: false, document: { content: 'disk', language: 'python', truncated: false } };
  state = reduce(state, { type: 'loaded', id: 'src/main.py', preview });
  state = reduce(state, { type: 'draft', id: 'src/main.py', draft: 'unsaved edits' });
  state = reduce(state, { type: 'open', targets: ['/example/project/src/main.py'] });
  state = reduce(state, { type: 'loaded', id: '/example/project/src/main.py', preview });
  assert.equal(Object.keys(state.documents).length, 1);
  assert.equal(state.documents['src/main.py'].draft, 'unsaved edits');
  assert.deepEqual(state.groups[0].tabs, ['src/main.py']);
  state = reduce(state, { type: 'open', targets: ['/example/project/src/main.py'] });
  assert.equal(Object.keys(state.documents).length, 1);
});
