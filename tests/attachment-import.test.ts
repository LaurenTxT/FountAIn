import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { attachmentPath, describeAttachments, importAttachments, resolveAttachments } from '../src/backend/attachments';

test('large user attachments import and resolve without a fixed per-file size cap', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fountain-attachment-'));
  try {
    const data = path.join(root, 'data');
    await mkdir(data);
    const source = path.join(root, 'large.txt');
    const content = Buffer.alloc(27 * 1024 * 1024, 65);
    content.write('Original large attachment');
    await writeFile(source, content);
    const [attachment] = importAttachments(data, [source]);
    assert.equal(attachment.size, content.length);
    assert.equal(attachment.name, 'large.txt');
    const stored = attachmentPath(data, attachment);
    assert.notEqual(stored, source);
    const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
    assert.equal(digest(await readFile(stored)), digest(content));
    assert.equal((await stat(source)).size, content.length);
    const resolved = resolveAttachments(data, [attachment]);
    assert.equal(resolved[0].size, content.length);
    assert.equal(resolved[0].path, stored);
    const description = describeAttachments(resolved, { paths: true, images: false });
    assert.ok(description.includes(stored));
    assert.ok(!description.includes('Original large attachment'));
    assert.throws(() => importAttachments(data, [root]), /不是文件/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
