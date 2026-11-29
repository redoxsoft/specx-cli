import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { runCli } from '../src/cli.js';
import { findExecutable } from '../src/core/which.js';
import { fakeCtx, fakeIo, fakeRunner, makeAgentExecutable, tempHome, testAssets } from './helpers.js';

test('commands: init with isTTY: false and no --yes/--dry-run -> exit 2, no runner calls, no prompts', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);
  const assets = testAssets();

  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);

  const code = await runCli(['init'], ctx, io, assets);

  assert.equal(code, 2, 'exits with 2');
  assert.equal(runner.calls.length, 0, 'no runner calls');
  assert.match(
    io.errText,
    /Run with --yes to set up without questions, or --dry-run to see the plan/,
  );
});

test('commands: init --dry-run --agent cursor -> plan printed, nothing written, exit 0', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);
  const assets = testAssets();

  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);

  const code = await runCli(['init', '--dry-run', '--agent', 'cursor'], ctx, io, assets);

  assert.equal(code, 0, 'exits with 0');
  assert.match(io.outText, /Cursor:/, 'prints Cursor in plan');
  assert.match(io.outText, /Add SpecX to Cursor's MCP servers/, 'prints MCP step in plan');

  const mcpJson = path.join(home, '.cursor', 'mcp.json');
  assert.equal(fs.existsSync(mcpJson), false, 'mcp.json was not written');
  const skillsDir = path.join(home, '.cursor', 'skills');
  assert.equal(fs.existsSync(skillsDir), false, 'skills folder was not written');
});

test('commands: init --yes --agent cursor on empty home with Cursor found -> exit 0, files written, summary hints', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);
  const assets = testAssets();

  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);

  const code = await runCli(['init', '--yes', '--agent', 'cursor'], ctx, io, assets);

  assert.equal(code, 0, 'exits with 0');

  // Verify files written
  const mcpJson = path.join(home, '.cursor', 'mcp.json');
  assert.equal(fs.existsSync(mcpJson), true, 'mcp.json was written');
  const skillFile = path.join(home, '.cursor', 'skills', 'specx', 'SKILL.md');
  assert.equal(fs.existsSync(skillFile), true, 'skill file was written');

  // Verify summary output
  assert.match(
    io.outText,
    /Cursor asks you to sign in to SpecX the first time you use it/,
    'contains sign-in hint',
  );
  assert.match(io.outText, /\/specx setup/, 'contains /specx setup hint');
});

test('commands: one agent failing (Claude install exits 1) and Cursor succeeding -> exit 1, Cursor still done', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const assets = testAssets();
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);

  makeAgentExecutable(ctx.tempBinDir, 'claude', ctx.platform);
  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);
  const claudeExe = findExecutable(ctx, 'claude');
  assert.ok(claudeExe, 'claude is resolved inside the temp bin');
  runner.setResponses({
    [`${claudeExe} plugin list --json`]: { stdout: '[]' },
    [`${claudeExe} plugin marketplace list --json`]: { stdout: '[]' },
    [`${claudeExe} plugin marketplace add ${assets.marketplace.gitUrl}`]: { code: 0 },
    [`${claudeExe} plugin install ${assets.plugin.id} --scope user`]: {
      code: 1,
      stderr: 'Failed to download plugin archive',
    },
  });

  const code = await runCli(['init', '--yes', '--agent', 'claude,cursor'], ctx, io, assets);

  assert.equal(code, 1, 'overall command exits with 1 due to failure');

  // Verify Cursor's files are still created and done
  const mcpJson = path.join(home, '.cursor', 'mcp.json');
  assert.equal(fs.existsSync(mcpJson), true, 'Cursor mcp.json was written');
  const skillFile = path.join(home, '.cursor', 'skills', 'specx', 'SKILL.md');
  assert.equal(fs.existsSync(skillFile), true, 'Cursor skill file was written');

  assert.match(io.outText, /Claude Code: Command exited with code 1/);
  assert.match(io.outText, /^✓ Cursor: set up$/m, 'Cursor still succeeds');
  assert.ok(
    runner.calls.some(
      (call) => call.command === claudeExe && call.args.join(' ') === `plugin install ${assets.plugin.id} --scope user`,
    ),
    'the failing call is the Claude install command',
  );
});

test('commands: status --json parses as JSON and exits 1 when nothing is installed', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, run: runner }, t);
  const assets = testAssets();

  const code = await runCli(['status', '--json'], ctx, io, assets);

  assert.equal(code, 1, 'exits 1 when nothing is installed');

  let parsed: { cli?: { version?: string }; agents?: unknown[] };
  try {
    parsed = JSON.parse(io.outText) as { cli?: { version?: string }; agents?: unknown[] };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    assert.fail(`status --json output must be valid JSON (${detail})`);
  }

  assert.ok(parsed.cli, 'output includes cli info');
  assert.ok(Array.isArray(parsed.agents), 'output includes agents array');
});

test('commands: unknown --agent foo -> exit 2 listing valid names', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, run: runner }, t);
  const assets = testAssets();

  const code = await runCli(['init', '--agent', 'foo'], ctx, io, assets);

  assert.equal(code, 2, 'exits 2 on unknown agent');
  assert.match(io.errText, /Unknown agent: foo/, 'identifies unknown agent');
  assert.match(io.errText, /Valid agents:/, 'lists valid agents');
  assert.match(io.errText, /claude-code/, 'lists claude-code');
  assert.match(io.errText, /codex/, 'lists codex');
  assert.match(io.errText, /cursor/, 'lists cursor');
});

test('commands: a Codex check that times out -> "not set up", no Codex sign-in hint, Cursor still set up, exit 1', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const assets = testAssets();
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);

  makeAgentExecutable(ctx.tempBinDir, 'codex', ctx.platform);
  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);
  const codexExe = findExecutable(ctx, 'codex');
  assert.ok(codexExe, 'codex is resolved inside the temp bin');
  runner.setResponses({
    [`${codexExe} plugin list --marketplace ${assets.marketplace.name} --json`]: { code: null, timedOut: true },
  });

  const code = await runCli(['init', '--yes', '--agent', 'codex,cursor'], ctx, io, assets);

  assert.equal(code, 1, 'exits 1 because Codex is not set up');
  assert.match(io.outText, /^Checking Codex…$/m, 'shows progress while checking');
  assert.match(io.outText, /^Cursor: Add SpecX to Cursor's MCP servers…$/m, 'shows progress while applying');
  assert.match(io.outText, /^! Codex: not set up$/m);
  assert.match(io.outText, /timed out/);
  assert.match(io.outText, /^✓ Cursor: set up$/m);
  assert.doesNotMatch(io.outText, /codex mcp login/, 'no sign-in hint for an agent that is not set up');
  assert.match(io.outText, /Cursor asks you to sign in/);
});

test('commands: init when everything is already set up -> "already set up", exit 0', async (t) => {
  const home = tempHome(t);
  const io = fakeIo(undefined, t);
  const assets = testAssets();
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);

  makeAgentExecutable(ctx.tempBinDir, 'codex', ctx.platform);
  const codexExe = findExecutable(ctx, 'codex');
  assert.ok(codexExe);
  runner.setResponses({
    [`${codexExe} plugin list --marketplace ${assets.marketplace.name} --json`]: {
      stdout: JSON.stringify({ installed: [{ pluginId: assets.plugin.id, version: assets.pluginVersion, enabled: true }] }),
    },
  });

  const code = await runCli(['init', '--yes', '--agent', 'codex'], ctx, io, assets);

  assert.equal(code, 0);
  assert.match(io.outText, /^✓ Codex: already set up$/m);
  assert.match(io.outText, /codex mcp login/);
});

const OVERLAP = /Cursor may also show SpecX from Claude Code/;

/** Cursor and Claude Code on a fake PATH; Claude Code reports these plugins. */
function cursorAndClaude(t: TestContext, plugins: unknown[], io = fakeIo(undefined, t)) {
  const home = tempHome(t);
  const runner = fakeRunner({}, t);
  const ctx = fakeCtx({ homeDir: home, isTTY: false, run: runner }, t);
  makeAgentExecutable(ctx.tempBinDir, 'cursor', ctx.platform);
  makeAgentExecutable(ctx.tempBinDir, 'claude', ctx.platform);
  const claude = findExecutable(ctx, 'claude');
  runner.setResponses({ [`${claude} plugin list --json`]: { stdout: JSON.stringify(plugins) } });
  return { home, ctx, io, assets: testAssets() };
}

test('commands: init says when the installed Claude plugin is outdated, and how to update it', async (t) => {
  const assets = testAssets();
  const old = cursorAndClaude(t, [{ id: assets.plugin.id, version: '1.0.0', enabled: true }]);
  await runCli(['init', '--dry-run', '--agent', 'claude'], old.ctx, old.io, assets);
  assert.match(old.io.outText, /SpecX 1\.0\.0 is installed; 9\.9\.9 is available: run `npx specx-cli@latest update`/);

  const current = cursorAndClaude(t, [{ id: assets.plugin.id, version: '9.9.9', enabled: true }]);
  await runCli(['init', '--dry-run', '--agent', 'claude'], current.ctx, current.io, assets);
  assert.match(current.io.outText, /SpecX 9\.9\.9 is already installed/);
});

test('commands: init for Cursor mentions the overlap with the Claude Code plugin', async (t) => {
  const assets = testAssets();
  const plugin = { id: assets.plugin.id, version: '9.9.9', enabled: true };
  for (const agents of ['cursor', 'claude,cursor']) {
    const { ctx, io } = cursorAndClaude(t, [plugin]);
    await runCli(['init', '--dry-run', '--agent', agents], ctx, io, assets);
    assert.match(io.outText, OVERLAP, agents);
    assert.match(io.outText, /Add SpecX to Cursor's MCP servers/, 'Cursor still gets its own entry');
  }

  const without = cursorAndClaude(t, []);
  await runCli(['init', '--dry-run', '--agent', 'cursor'], without.ctx, without.io, assets);
  assert.doesNotMatch(without.io.outText, OVERLAP);

  const claudeOnly = cursorAndClaude(t, [plugin]);
  await runCli(['init', '--dry-run', '--agent', 'claude'], claudeOnly.ctx, claudeOnly.io, assets);
  assert.doesNotMatch(claudeOnly.io.outText, OVERLAP);
});

test('commands: an entry pointing elsewhere says how to fix it, except in remove', async (t) => {
  const { home, ctx, io, assets } = cursorAndClaude(t, [{ id: testAssets().plugin.id, enabled: true }]);
  fs.mkdirSync(path.join(home, '.cursor'));
  fs.writeFileSync(
    path.join(home, '.cursor', 'mcp.json'),
    '{"mcpServers":{"specx":{"url":"http://localhost:8765/mcp"}}}',
  );
  await runCli(['init', '--dry-run', '--agent', 'cursor'], ctx, io, assets);
  assert.match(io.outText, /points to http:\/\/localhost:8765\/mcp\); to use SpecX here, rename or remove that entry in .*mcp\.json/);
  assert.doesNotMatch(io.outText, OVERLAP, 'there is no SpecX entry to sign in to yet');

  const removeIo = fakeIo(undefined, t);
  await runCli(['remove', '--dry-run', '--agent', 'cursor'], ctx, removeIo, assets);
  assert.match(removeIo.outText, /left alone/);
  assert.doesNotMatch(removeIo.outText, /rename or remove/);
});

test('commands: an older SpecX skill is shown as an update', async (t) => {
  const { home, ctx, io, assets } = cursorAndClaude(t, []);
  const dir = path.join(home, '.cursor', 'skills', 'specx');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'SKILL.md'), '# SpecX\n<!-- specx-plugin: abc123 version: 1.0.0 -->\n');
  await runCli(['init', '--dry-run', '--agent', 'cursor'], ctx, io, assets);
  assert.match(io.outText, /update skill specx in /);
  if (ctx.platform !== 'win32') assert.match(io.outText, /update skill specx in ~\/\.cursor\/skills\/specx/);
});

test('commands: declining init says nothing changed', async (t) => {
  const { home, ctx, io, assets } = cursorAndClaude(t, [], fakeIo({ confirmAnswers: [false] }, t));
  ctx.isTTY = true;
  assert.equal(await runCli(['init', '--agent', 'cursor'], ctx, io, assets), 0);
  assert.match(io.outText, /No changes made\./);
  assert.equal(fs.existsSync(path.join(home, '.cursor')), false);
});
