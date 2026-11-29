import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { Platform } from '../src/core/context.js';
import { offerRunnerSetup } from '../src/runner/setup-offer.js';
import { STARTER_FILES } from '../src/runner/templates.js';
import { fakeCtx, fakeIo, tempHome, type FakeCtx, type FakeIo } from './helpers.js';

function armProcessGuards(ctx: FakeCtx): { spawned: number } {
  const state = { spawned: 0 };
  ctx.spawnAgent = () => {
    state.spawned += 1;
    throw new Error('tests must not spawn a process');
  };
  ctx.killProcessGroup = () => {
    throw new Error('tests must not signal a process');
  };
  return state;
}

function recordingIo(inner: FakeIo, prompts: string[]): FakeIo {
  return {
    ...inner,
    get outText() {
      return inner.outText;
    },
    get errText() {
      return inner.errText;
    },
    confirm(opts) {
      prompts.push(opts.message);
      return inner.confirm(opts);
    },
    select(opts) {
      prompts.push(opts.message);
      return inner.select(opts);
    },
  };
}

function runnerToml(cwd: string): string {
  return path.join(cwd, '.specx', 'runner.toml');
}

const OFFER = 'Also run pipelines from SpecX on this computer? This saves a runner config in this folder; you start the runner yourself.';
const PERMISSIONS = 'What may Claude Code do without asking?';
const CHECK = 'Run the check now? It only passes once Claude Code is signed in to SpecX.';

function linuxCtx(t: TestContext, cwd: string): FakeCtx {
  return fakeCtx({ cwd, homeDir: cwd, isTTY: true, platform: 'linux' }, t);
}

test('runner setup: declining the offer writes no file', async (t) => {
  const cwd = tempProject(t);
  const ctx = linuxCtx(t, cwd);
  const guard = armProcessGuards(ctx);
  const prompts: string[] = [];
  const io = recordingIo(fakeIo({ confirmAnswers: [false] }, t), prompts);

  await offerRunnerSetup(ctx, io, { readyAgentIds: ['claude-code'], yes: false, dryRun: false });

  assert.deepEqual(prompts, [OFFER]);
  assert.equal(fs.existsSync(runnerToml(cwd)), false);
  assert.equal(guard.spawned, 0);
  assert.equal(io.errText, '');
});

test('runner setup: accepting Claude Code and choosing edit-only writes the claude-edit starter', async (t) => {
  const cwd = tempProject(t);
  const ctx = linuxCtx(t, cwd);
  const guard = armProcessGuards(ctx);
  const prompts: string[] = [];
  const io = recordingIo(fakeIo({ confirmAnswers: [true, false], selectAnswers: ['claude-edit'] }, t), prompts);
  const claudeEdit = STARTER_FILES.find((file) => file.id === 'claude-edit');
  assert.ok(claudeEdit);

  await offerRunnerSetup(ctx, io, { readyAgentIds: ['claude-code'], yes: false, dryRun: false });

  assert.deepEqual(prompts, [OFFER, PERMISSIONS, CHECK]);
  assert.equal(fs.readFileSync(runnerToml(cwd), 'utf8'), claudeEdit.toml);
  assert.ok(io.outLines.includes('  1. Open Claude Code in this folder and sign in to SpecX, if you haven\'t yet.'));
  assert.ok(io.outLines.includes('  2. Check it can use SpecX from here: npx specx-cli runner test'));
  assert.ok(io.outLines.includes('  3. Start the runner: npx specx-cli runner'));
  assert.equal(io.outText.includes('Checking that'), false);
  assert.equal(guard.spawned, 0);
  assert.equal(io.errText, '');
});

test('runner setup: keeping an existing file leaves it unchanged', async (t) => {
  const cwd = tempProject(t);
  const file = runnerToml(cwd);
  const original = 'agent = "codex"\n# original\n';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  const ctx = linuxCtx(t, cwd);
  const guard = armProcessGuards(ctx);
  const prompts: string[] = [];
  const shown = path.join('.specx', 'runner.toml');
  const io = recordingIo(fakeIo({ confirmAnswers: [true, false, false], selectAnswers: ['claude-edit'] }, t), prompts);

  await offerRunnerSetup(ctx, io, { readyAgentIds: ['claude-code'], yes: false, dryRun: false });

  assert.deepEqual(prompts, [
    OFFER,
    PERMISSIONS,
    `${shown} already exists here. Replace it?`,
    CHECK,
  ]);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(io.outLines.includes(`  Kept your existing ${shown}.`));
  assert.equal(guard.spawned, 0);
  assert.equal(io.errText, '');
});

const notOffered: {
  name: string;
  yes: boolean;
  dryRun: boolean;
  isTTY: boolean;
  platform: Platform;
  ready: string[];
}[] = [
  { name: '--yes', yes: true, dryRun: false, isTTY: true, platform: 'linux', ready: ['claude-code'] },
  { name: '--dry-run', yes: false, dryRun: true, isTTY: true, platform: 'linux', ready: ['claude-code'] },
  { name: 'not a TTY', yes: false, dryRun: false, isTTY: false, platform: 'linux', ready: ['claude-code'] },
  { name: 'win32', yes: false, dryRun: false, isTTY: true, platform: 'win32', ready: ['claude-code'] },
  { name: 'only agy is ready', yes: false, dryRun: false, isTTY: true, platform: 'linux', ready: ['agy'] },
];

for (const item of notOffered) {
  test(`runner setup: not offered when ${item.name}`, async (t) => {
    const cwd = tempProject(t);
    const ctx = fakeCtx({
      cwd,
      homeDir: cwd,
      isTTY: item.isTTY,
      platform: item.platform,
    }, t);
    const guard = armProcessGuards(ctx);
    const io = fakeIo(undefined, t);

    await offerRunnerSetup(ctx, io, {
      readyAgentIds: item.ready,
      yes: item.yes,
      dryRun: item.dryRun,
    });

    assert.deepEqual(io.outLines, []);
    assert.deepEqual(io.errLines, []);
    assert.equal(fs.existsSync(runnerToml(cwd)), false);
    assert.equal(guard.spawned, 0);
  });
}

function tempProject(t: TestContext): string {
  return tempHome(t);
}
