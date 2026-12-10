import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface AttachedPdfText { text: string; pages: number; totalPages: number; status: string }

/** Cached beside the stored attachment, never beside or inside the user's original PDF. */
export function attachedPdfText(source: string): AttachedPdfText {
  const cache = path.join(path.dirname(source), '.pdf-text-v1.json');
  const info = statSync(source);
  const cached = (): AttachedPdfText | undefined => {
    try {
      const value = JSON.parse(readFileSync(cache, 'utf8'));
      if (value.schema === 1 && value.size === info.size && value.mtime === info.mtimeMs && typeof value.text === 'string' && value.text.length <= 120_000) return value;
    } catch { /* Extract missing or stale text once. */ }
    return undefined;
  };
  const ready = cached();
  if (ready) return ready;
  const bundled = fileURLToPath(new URL('./pdf-text.mjs', import.meta.url));
  const sourceHelper = fileURLToPath(new URL('./pdf-text.ts', import.meta.url));
  const helper = existsSync(bundled) ? bundled : existsSync(sourceHelper) ? sourceHelper : path.resolve('dist/pdf-text.mjs');
  try {
    execFileSync(process.execPath, [...(helper.endsWith('.ts') ? ['--import', 'tsx'] : []), helper, source, cache], { windowsHide: true, timeout: 30_000, maxBuffer: 64 * 1024, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    return cached() ?? { text: '', pages: 0, totalPages: 0, status: 'error' };
  } catch {
    // A failed or timed-out parse must not be retried for every member/ballot.
    try { writeFileSync(cache, JSON.stringify({ schema: 1, size: info.size, mtime: info.mtimeMs, text: '', pages: 0, totalPages: 0, status: 'error' })); } catch { /* A read-only store can still report failure. */ }
    return { text: '', pages: 0, totalPages: 0, status: 'error' };
  }
}
