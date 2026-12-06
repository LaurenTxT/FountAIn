import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { RoundResultReader } from '../src/backend/round-results';
import { readEmbeddedDocument } from '../src/backend/document-preview';
import type { Store } from '../src/backend/store';

test('PDF, Word and image previews preserve bytes and remain project scoped', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fountain-preview-'));
  const reader = new RoundResultReader({ get: () => ({ id: 'test', directory }) } as unknown as Store);
  try {
    const fixtures = [
      ['report.pdf', Buffer.from('%PDF-1.7\n% binary \x00\xff'), 'pdf'],
      ['report.docx', Buffer.from([80, 75, 3, 4, 0, 255]), 'docx'],
      ['image.png', Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKs0AAAAASUVORK5CYII=', 'base64'), 'image'],
      ['image.gif', Buffer.from('GIF89a\x00\xff'), 'image'],
      ['image.BMP', Buffer.from('BM\x00\xff'), 'image'],
    ] as const;
    for (const [target, content, kind] of fixtures) {
      await writeFile(path.join(directory, target), content);
      const result = await reader.readDocument({ projectId: 'test', target });
      assert.equal(result.media?.kind, kind);
      assert.equal(result.media?.size, content.length);
      assert.deepEqual(Buffer.from(result.media!.base64, 'base64'), content);
      assert.equal(result.document, undefined);
      assert.equal(result.openable, true);
    }
    await assert.rejects(reader.readDocument({ projectId: 'test', target: '../outside.pdf' }));
    await writeFile(path.join(directory, 'bad.pdf'), 'not a PDF');
    const invalid = await reader.readDocument({ projectId: 'test', target: 'bad.pdf' });
    assert.ok(invalid.previewError?.includes('PDF'));
    assert.equal(invalid.openable, true);
    assert.equal(invalid.media, undefined);
    await writeFile(path.join(directory, 'old.doc'), Buffer.from([0, 255]));
    const old = await reader.readDocument({ projectId: 'test', target: 'old.doc' });
    assert.ok(old.previewError?.includes('.docx'));
    assert.equal(old.openable, true);
    assert.ok((await readEmbeddedDocument(path.join(directory, 'bad.pdf'), 81 * 1024 ** 2)).previewError?.includes('上限'));
  } finally { await rm(directory, { recursive: true, force: true }); }
});
