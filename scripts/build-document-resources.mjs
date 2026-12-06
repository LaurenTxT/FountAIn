import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
/** Bundle offline PDF data and notices for the browser-only document libraries. */
export async function buildDocumentResources() {
  for (const folder of ['cmaps', 'standard_fonts', 'wasm']) {
    await cp(path.join(root, 'node_modules/pdfjs-dist', folder), path.join(root, 'dist/renderer/pdfjs', folder), { recursive: true });
  }
  const seen = new Set(), notices = [];
  async function collect(manifestPath) {
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    const identity = manifest.name + '@' + manifest.version;
    if (seen.has(identity)) return;
    seen.add(identity);
    const directory = path.dirname(manifestPath);
    const licenses = (await readdir(directory)).filter(name => /^(?:licen[cs]e|notice|copyright)(?:[.-]|$)/i.test(name));
    notices.push(identity + '\nLicense: ' + manifest.license);
    for (const name of licenses) notices.push(name + '\n' + await readFile(path.join(directory, name), 'utf8'));
    const require = createRequire(manifestPath);
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      await collect(require.resolve(name + '/package.json'));
    }
  }
  await collect(path.join(root, 'node_modules/pdfjs-dist/package.json'));
  await collect(path.join(root, 'node_modules/docx-preview/package.json'));
  await mkdir(path.join(root, 'dist/third-party'), { recursive: true });
  await writeFile(path.join(root, 'dist/third-party/DOCUMENT_PREVIEW_LICENSES.txt'), notices.join('\n\n--------------------\n\n'));
}
