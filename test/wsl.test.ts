import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { cursorAgent } from '../src/agents/cursor.js';
import { vscodeAgent } from '../src/agents/vscode.js';
import type { Agent } from '../src/agents/types.js';
import { fakeCtx, tempHome } from './helpers.js';

const WINDOWS_BIN = '/mnt/c/fake/bin';

/**
 * A WSL ctx whose only launcher is a Windows binary under /mnt. Nothing under /mnt is created:
 * statSync is mocked for that one folder, so the real Windows drive is never touched.
 */
function wslCtx(t: TestContext, launcher: string): { home: string; ctx: ReturnType<typeof fakeCtx> } {
  const home = tempHome(t);
  const realStatSync = fs.statSync;
  t.mock.method(fs, 'statSync', ((p: fs.PathLike, ...rest: unknown[]) => {
    if (String(p) === `${WINDOWS_BIN}/${launcher}`) {
      return { isFile: () => true, mode: 0o100755 } as fs.Stats;
    }
    return (realStatSync as (...args: unknown[]) => fs.Stats)(p, ...rest);
  }) as typeof fs.statSync);
  const ctx = fakeCtx({ homeDir: home, platform: 'linux', env: { PATH: WINDOWS_BIN, WSL_DISTRO_NAME: 'Ubuntu' } }, t);
  return { home, ctx };
}

const cases: { agent: Agent; launcher: string; serverDir: string; homeDir: string }[] = [
  { agent: vscodeAgent, launcher: 'code', serverDir: '.vscode-server', homeDir: '.copilot' },
  { agent: vscodeAgent, launcher: 'code', serverDir: '.vscode-server-insiders', homeDir: '.copilot' },
  { agent: cursorAgent, launcher: 'cursor', serverDir: '.cursor-server', homeDir: '.cursor' },
];

for (const { agent, launcher, serverDir, homeDir } of cases) {
  test(`wsl: ${agent.id} with a Windows ${launcher} and ~/${serverDir} -> found (Remote-WSL)`, { skip: process.platform === 'win32' }, (t) => {
    const { home, ctx } = wslCtx(t, launcher);
    fs.mkdirSync(path.join(home, serverDir), { recursive: true });
    const det = agent.detect(ctx);
    assert.equal(det.found, true);
    assert.equal(det.executable, null);
    assert.equal(det.note, undefined);
  });

  test(`wsl: ${agent.id} with a Windows ${launcher}, no ~/${serverDir} -> not found, with note`, { skip: process.platform === 'win32' }, (t) => {
    const { home, ctx } = wslCtx(t, launcher);
    // A Linux home folder alone is not enough: the Windows agent reads the Windows config.
    fs.mkdirSync(path.join(home, homeDir), { recursive: true });
    const det = agent.detect(ctx);
    assert.equal(det.found, false);
    assert.equal(det.executable, `${WINDOWS_BIN}/${launcher}`);
    assert.match(det.note ?? '', /Windows binary/);
  });
}
