import { readFile, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

/** Runs in a disposable process, so malformed PDFs cannot stall the room indefinitely. */
async function main() {
  const [source, output] = process.argv.slice(2);
  if (!source || !output) throw new Error('Missing PDF extraction arguments');
  const info = await stat(source);
  const resources = path.dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
  const task = getDocument({ data: new Uint8Array(await readFile(source)), useSystemFonts: true,
    cMapUrl: path.join(resources, 'cmaps').replaceAll('\\', '/') + '/', cMapPacked: true,
    standardFontDataUrl: path.join(resources, 'standard_fonts').replaceAll('\\', '/') + '/', useWorkerFetch: false });
  let text = '', pages = 0, totalPages = 0, emptyPages = 0, status = 'ready';
  try {
    const pdf = await task.promise;
    totalPages = pdf.numPages;
    for (let page = 1; page <= Math.min(totalPages, 80) && text.length < 120_000; page++) {
      const content = await (await pdf.getPage(page)).getTextContent();
      const body = content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim();
      if (!body) emptyPages++;
      text += `\n[第 ${page} 页]${body ? '\n' + body : ' 未提取到文字'}\n`;
      pages++;
    }
    if (!text.replace(/\[第 \d+ 页\] 未提取到文字/g, '').trim()) status = 'empty';
    else if (emptyPages || pages < totalPages || text.length > 120_000) status = 'partial';
    text = text.slice(0, 120_000);
  } catch (error) {
    status = (error as { name?: string }).name === 'PasswordException' ? 'password' : 'error';
  } finally { await task.destroy(); }
  await writeFile(output, JSON.stringify({ schema: 1, size: info.size, mtime: info.mtimeMs, text, pages, totalPages, status }), 'utf8');
}
void main().catch(() => { process.exitCode = 1; });
