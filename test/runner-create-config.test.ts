import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { runRunnerCommand } from '../src/runner/command.js';
import { offerToCreateConfig } from '../src/runner/create-config.js';
import { STARTER_FILES } from '../src/runner/templates.js';
import { fakeCtx, fakeIo, makeAgentExecutable, tempHome, type FakeCtx } from './helpers.js';

const DEFAULT = '.specx/runner.toml';

/** A project with these agents on a fake PATH. Uses the real platform so PATH lookups work on Windows. */
function project(t: TestContext, agents: string[], isTTY = true): FakeCtx {
  const home = tempHome(t);
  const cwd = path.join(home, 'project');
  fs.mkdirSync(cwd);
  const ctx = fakeCtx({ homeDir: home, cwd, isTTY }, t);
  for (const name of agents) makeAgentExecutable(ctx.tempBinDir, name, ctx.platform);
  ctx.spawnAgent = () => {
    throw new Error('tests must not spawn a process');
  };
  return ctx;
}

function starter(id: string): string {
  const found = STARTER_FILES.find((f) => f.id === id);
  assert.ok(found);
  return found.toml;
}

test('create config: one agent installed asks only for permission', async (t) => {
  const ctx = project(t, ['claude']);
  const io = fakeIo({ confirmAnswers: [true], selectAnswers: ['claude-edit'] }, t);
  assert.equal(await offerToCreateConfig(ctx, io, DEFAULT), 'created');
  assert.equal(fs.readFileSync(path.join(ctx.cwd, DEFAULT), 'utf8'), starter('claude-edit'));
});

test('create config: several agents ask which one, at the path the user passed', async (t) => {
  const ctx = project(t, ['claude', 'codex']);
  const io = fakeIo({ confirmAnswers: [true], selectAnswers: ['codex', 'codex-sandbox'] }, t);
  assert.equal(await offerToCreateConfig(ctx, io, 'deep/er/codex.toml'), 'created');
  assert.equal(fs.readFileSync(path.join(ctx.cwd, 'deep', 'er', 'codex.toml'), 'utf8'), starter('codex-sandbox'));
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.specx')), false);
});

test('create config: an allow-everything preset asks before saving', async (t) => {
  const ctx = project(t, ['cursor-agent']);
  const no = fakeIo({ confirmAnswers: [true, false] }, t);
  assert.equal(await offerToCreateConfig(ctx, no, DEFAULT), 'declined');
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.specx')), false);

  const asked: { message: string; default?: boolean }[] = [];
  const yes = fakeIo(undefined, t);
  yes.confirm = async (opts) => {
    asked.push(opts);
    return true;
  };
  assert.equal(await offerToCreateConfig(ctx, yes, DEFAULT), 'created');
  assert.match(asked[1]?.message ?? '', /Cursor will be able to run any command without asking/);
  assert.equal(asked[1]?.default, false);
});

test('create config: names what to ignore only in a git folder that does not ignore it', async (t) => {
  const run = async (gitignore: string | null, git: boolean): Promise<string> => {
    const ctx = project(t, ['claude']);
    if (git) fs.mkdirSync(path.join(ctx.cwd, '.git'));
    if (gitignore !== null) fs.writeFileSync(path.join(ctx.cwd, '.gitignore'), gitignore);
    const io = fakeIo({ confirmAnswers: [true], selectAnswers: ['claude-edit'] }, t);
    assert.equal(await offerToCreateConfig(ctx, io, DEFAULT), 'created');
    return io.outText;
  };
  assert.match(await run('node_modules/\n', true), /add \.specx\/ to \.gitignore/);
  assert.doesNotMatch(await run('node_modules/\n.specx/\n', true), /gitignore/);
  assert.doesNotMatch(await run('/.specx\n', true), /gitignore/);
});

test('create config: no agent installed saves the custom file to edit', async (t) => {
  const ctx = project(t, []);
  const io = fakeIo({ confirmAnswers: [true] }, t);
  assert.equal(await offerToCreateConfig(ctx, io, DEFAULT), 'edit-first');
  assert.equal(fs.readFileSync(path.join(ctx.cwd, DEFAULT), 'utf8'), starter('custom'));
});

test('create config: declining writes nothing', async (t) => {
  const ctx = project(t, ['claude']);
  const io = fakeIo({ confirmAnswers: [false] }, t);
  assert.equal(await offerToCreateConfig(ctx, io, DEFAULT), 'declined');
  assert.equal(fs.existsSync(path.join(ctx.cwd, '.specx')), false);
});

test('create config: not offered without a terminal or for something that is not a .toml file', async (t) => {
  const io = fakeIo(undefined, t);
  assert.equal(await offerToCreateConfig(project(t, ['claude'], false), io, DEFAULT), 'not-offered');
  assert.equal(await offerToCreateConfig(project(t, ['claude']), io, 'tset'), 'not-offered');
  assert.equal(io.outText, '');
});

test('create config: a file that appears meanwhile is never replaced', async (t) => {
  const ctx = project(t, ['cursor-agent']);
  const file = path.join(ctx.cwd, 'mine.toml');
  const io = fakeIo(undefined, t);
  io.confirm = async () => {
    fs.writeFileSync(file, 'mine');
    return true;
  };
  await assert.rejects(offerToCreateConfig(ctx, io, 'mine.toml'), /EEXIST/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'mine');
});

const posix = { skip: process.platform === 'win32' ? 'the runner refuses on Windows' : false };

test('runner command: a mistyped command is not offered as a file', posix, async (t) => {
  const ctx = project(t, ['claude']);
  const io = fakeIo(undefined, t);
  assert.equal(await runRunnerCommand(['tset'], ctx, io), 1);
  assert.match(io.errText, /Unknown command or config file: tset/);
});

test('runner command: after creating the file, the command that was asked for continues', posix, async (t) => {
  const ctx = project(t, ['claude']);
  const io = fakeIo({ confirmAnswers: [true], selectAnswers: ['claude-edit'] }, t);
  // The guard in project() stops the check exactly where it would start the agent.
  assert.equal(await runRunnerCommand(['test'], ctx, io), 1);
  assert.match(io.outText, /Saved .*runner\.toml for Claude Code/);
  assert.match(io.outText, /Checking that Claude Code can use SpecX/);
  assert.match(io.errText, /tests must not spawn a process/);
});

test('runner command: declining exits 1, and Ctrl+C in a question exits 130', posix, async (t) => {
  const declined = fakeIo({ confirmAnswers: [false] }, t);
  assert.equal(await runRunnerCommand(['test'], project(t, ['claude']), declined), 1);
  const cancelled = fakeIo(undefined, t);
  cancelled.confirm = async () => {
    throw Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' });
  };
  assert.equal(await runRunnerCommand([], project(t, ['claude']), cancelled), 130);
  assert.match(cancelled.outText, /Cancelled\./);
});
