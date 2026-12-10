import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { attachmentPath, describeAttachments, importAttachments, resolveAttachments } from '../src/backend/attachments';
import { EngineAttachments } from '../src/backend/engine-attachments';
import type { MemberProfile, RoomMessage } from '../src/shared/types';
import type { Store } from '../src/backend/store';

function pdf(text: string): Buffer {
  const stream = text ? `BT /F1 12 Tf 40 700 Td (${text}) Tj ET` : '';
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`];
  let body = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((value, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${value}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(body);
}

test('room members receive uploaded PDF text, including files uploaded before extraction was added', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'fountain-pdf-'));
  try {
    const source = path.join(root, 'report.pdf');
    await writeFile(source, pdf('Project outcome and supporting evidence'));
    const [attachment] = importAttachments(root, [source]);
    const engine = new EngineAttachments({ dataDirectory: root } as Store, () => false);
    const member = { id: 'test', name: 'Test', executor: 'codex' } as MemberProfile;
    const material = engine.room(member, [{ attachments: [attachment] } as RoomMessage]);
    assert.ok(material.text.includes('Project outcome and supporting evidence'));
    assert.ok(material.text.includes('[第 1 页]'));
    assert.ok(!material.text.includes('聊天室里无法打开'));
    assert.ok(!material.text.includes(root));
    const stored = attachmentPath(root, attachment), cache = path.join(path.dirname(stored), '.pdf-text-v1.json');
    const before = (await stat(cache)).mtimeMs;
    assert.equal(engine.room(member, [{ attachments: [attachment] } as RoomMessage]).text, material.text);
    assert.equal((await stat(cache)).mtimeMs, before);
    await writeFile(stored, pdf('Updated project outcome'));
    const later = new Date(Date.now() + 2000);
    await utimes(stored, later, later);
    const refreshed = describeAttachments(resolveAttachments(root, [attachment]), { paths: false, images: false });
    assert.ok(refreshed.includes('Updated project outcome'));
    assert.ok(!refreshed.includes('supporting evidence'));
    assert.deepEqual(await readFile(source), pdf('Project outcome and supporting evidence'));
    await writeFile(source, pdf(''));
    const [empty] = importAttachments(root, [source]);
    assert.ok(describeAttachments(resolveAttachments(root, [empty]), { paths: false, images: false }).includes('可能是扫描件'));
    await writeFile(source, '%PDF-1.4\ncorrupt');
    const [bad] = importAttachments(root, [source]);
    assert.ok(describeAttachments(resolveAttachments(root, [bad]), { paths: false, images: false }).includes('正文解析失败'));
  } finally { await rm(root, { recursive: true, force: true }); }
});
