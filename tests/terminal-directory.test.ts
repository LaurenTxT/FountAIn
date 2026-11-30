import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { TerminalManager, type TerminalHost } from '../src/backend/terminal-manager';
import type { Store } from '../src/backend/store';

test('file terminals start in the selected subdirectory without injecting a cd command', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'fountain-terminal-'));
  const folder = "source files' example";
  await mkdir(path.join(directory, folder));
  await writeFile(path.join(directory, 'file.py'), '# code');
  const manager = new TerminalManager({ get: () => ({ id: 'project', directory }) } as unknown as Store, {} as TerminalHost);
  const launches: { cwd: string; initialCommand?: string }[] = [];
  Object.defineProperty(manager, 'spawnInApp', { value: (params: { cwd: string; initialCommand?: string }) => { launches.push(params); return {}; } });
  try {
    manager.create({ projectId: 'project', relativeDirectory: folder });
    assert.equal(launches[0].cwd, path.join(directory, folder));
    assert.equal(launches[0].initialCommand, undefined);
    manager.create({ projectId: 'project' });
    assert.equal(launches[1].cwd, directory);
    for (const relativeDirectory of ['../outside', 'file.py', 'missing', directory]) {
      assert.throws(() => manager.create({ projectId: 'project', relativeDirectory }));
    }
    assert.equal(launches.length, 2);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
