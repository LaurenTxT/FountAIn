import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { RoundResultReader } from '../src/backend/round-results';
import type { Store } from '../src/backend/store';

test('project documents preview source files without enabling script execution', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'fountain-document-'));
  const reader = new RoundResultReader({
    get: (table: string, id: string) => table === 'projects' && id === 'test' ? { id, directory } : undefined,
  } as unknown as Store);
  try {
    for (const name of ['example.py', 'example.PY', 'example.ts', 'example.ps1', 'example.sh', 'example.sql', 'example.md']) {
      const content = '# example\nprint("你好")\n';
      await writeFile(path.join(directory, name), content);
      const result = await reader.readDocument({ projectId: 'test', target: name });
      assert.equal(result.document?.content, content, name);
      assert.equal(result.document?.truncated, false);
      assert.equal(result.openable, name.endsWith('.md'), name);
      if (name.toLowerCase().endsWith('.py')) assert.equal(result.document?.language, 'python');
    }
    await writeFile(path.join(directory, 'empty.py'), '');
    assert.equal((await reader.readDocument({ projectId: 'test', target: 'empty.py' })).document?.content, '');
    await writeFile(path.join(directory, 'image.png'), Buffer.from([137, 80, 78, 71, 0]));
    assert.equal((await reader.readDocument({ projectId: 'test', target: 'image.png' })).document, undefined);
    await writeFile(path.join(directory, 'binary.py'), Buffer.from([0, 1, 2]));
    await assert.rejects(reader.readDocument({ projectId: 'test', target: 'binary.py' }), /二进制/);
    await assert.rejects(reader.readDocument({ projectId: 'test', target: '../outside.py' }));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
