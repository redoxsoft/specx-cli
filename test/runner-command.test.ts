import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { runCli } from '../src/cli.js';
import { runRunnerCommand } from '../src/runner/command.js';
import { fakeCtx, fakeIo, tempHome, testAssets, type FakeCtx } from './helpers.js';

function armProcessGuards(ctx: FakeCtx): void {
  ctx.spawnAgent = () => {
    throw new Error('tests must not spawn a process');
  };
  ctx.killProcessGroup = () => {
    throw new Error('tests must not signal a process');
  };
}

describe('runner command', { concurrency: false }, () => {
  test('runner command: --help prints the runner help and returns 0', async (t) => {
    const cwd = tempHome(t);
    const ctx = fakeCtx({ platform: 'linux', cwd, homeDir: cwd, isTTY: false }, t);
    armProcessGuards(ctx);
    const io = fakeIo(undefined, t);

    const code = await runRunnerCommand(['--help'], ctx, io);

    assert.equal(code, 0);
    assert.match(io.outText, /specx-cli runner \[file\]/);
    assert.match(io.outText, /Run SpecX pipelines from the web app on your own agent CLI\./);
    assert.match(io.outText, /specx-cli runner test \[file\]/);
    assert.match(io.outText, /--server <url>/);
    assert.equal(io.errText, '');
  });

  test('runner command: win32 rejects every subcommand', async (t) => {
    const cwd = tempHome(t);
    const ctx = fakeCtx({ platform: 'win32', cwd, homeDir: cwd, isTTY: true }, t);
    armProcessGuards(ctx);

    for (const args of [['--help'], ['test'], ['logout'], ['project.toml']]) {
      const io = fakeIo(undefined, t);
      const code = await runRunnerCommand(args, ctx, io);
      assert.equal(code, 1);
      assert.equal(io.errText, 'specx-cli runner works on macOS and Linux only for now.');
      assert.equal(io.outText, '');
    }
  });

  test('runner command: a missing config prints the starter and the runner commands', async (t) => {
    const cwd = tempHome(t);
    const ctx = fakeCtx({ platform: 'linux', cwd, homeDir: cwd, isTTY: false }, t);
    armProcessGuards(ctx);
    const io = fakeIo(undefined, t);

    const code = await runRunnerCommand([], ctx, io);

    assert.equal(code, 1);
    assert.match(io.outText, /No \.specx\/runner\.toml here\./);
    assert.match(io.outText, /agent = "claude"/);
    assert.match(io.outText, /npx specx-cli runner test/);
    assert.match(io.outText, /and start the runner: npx specx-cli runner/);
    assert.equal(io.errText, '');
  });

  test('runner command: runCli routes runner help and does not reject --server', async (t) => {
    const cwd = tempHome(t);
    const ctx = fakeCtx({ platform: 'linux', cwd, homeDir: cwd, isTTY: false }, t);
    armProcessGuards(ctx);
    const assets = testAssets();

    const helpIo = fakeIo(undefined, t);
    const helpCode = await runCli(['runner', '--help'], ctx, helpIo, assets);
    assert.equal(helpCode, 0);
    assert.match(helpIo.outText, /Run SpecX pipelines from the web app on your own agent CLI\./);
    assert.equal(helpIo.outText.includes('Usage: npx specx-cli@latest <command>'), false);
    assert.equal(helpIo.errText, '');

    const serverIo = fakeIo(undefined, t);
    const serverCode = await runCli(
      ['runner', '--server', 'https://example.invalid', '--help'],
      ctx,
      serverIo,
      assets,
    );
    assert.equal(serverCode, 0);
    assert.match(serverIo.outText, /--server <url>/);
    assert.equal(serverIo.errText, '');
  });
});
