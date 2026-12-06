import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { EmbeddedDocument } from '../shared/round-results';

const FORMATS: Record<string, { kind: EmbeddedDocument['kind']; mime: string; limit: number }> = {
  '.pdf': { kind: 'pdf', mime: 'application/pdf', limit: 80 * 1024 ** 2 },
  '.docx': { kind: 'docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', limit: 24 * 1024 ** 2 },
  '.png': { kind: 'image', mime: 'image/png', limit: 24 * 1024 ** 2 },
  '.jpg': { kind: 'image', mime: 'image/jpeg', limit: 24 * 1024 ** 2 },
  '.jpeg': { kind: 'image', mime: 'image/jpeg', limit: 24 * 1024 ** 2 },
  '.webp': { kind: 'image', mime: 'image/webp', limit: 24 * 1024 ** 2 },
  '.gif': { kind: 'image', mime: 'image/gif', limit: 24 * 1024 ** 2 },
  '.bmp': { kind: 'image', mime: 'image/bmp', limit: 24 * 1024 ** 2 },
};

/** Read only a validated project file; binary bytes are kept out of text redaction. */
export async function readEmbeddedDocument(target: string, size: number): Promise<{ media?: EmbeddedDocument; previewError?: string }> {
  const ext = path.extname(target).toLowerCase();
  if (ext === '.doc') return { previewError: '旧版 .doc 暂不支持内嵌预览。请用 Word 另存为 .docx 后查看，或点击“外部打开”。' };
  const format = FORMATS[ext];
  if (!format) return {};
  if (size > format.limit) return { previewError: `文件超过内嵌预览上限（${format.limit / 1024 ** 2} MB），请使用“外部打开”。` };
  const bytes = await readFile(target);
  if (bytes.length > format.limit) return { previewError: '文件读取期间变大，请重新读取或使用“外部打开”。' };
  if (format.kind === 'pdf' && !bytes.subarray(0, 1024).includes(Buffer.from('%PDF-'))) return { previewError: '文件没有有效的 PDF 文件头，请检查文件或使用“外部打开”。' };
  if (format.kind === 'docx' && !bytes.subarray(0, 4).equals(Buffer.from([80, 75, 3, 4]))) return { previewError: '文件不是有效的 .docx 压缩文档，请检查文件或使用“外部打开”。' };
  return { media: { kind: format.kind, mime: format.mime, base64: bytes.toString('base64'), size: bytes.length } };
}
