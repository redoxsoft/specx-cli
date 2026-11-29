import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { afterEach, beforeEach, mock, type TestContext } from 'node:test';
import { ConfigError, ConfigMissingError, loadConfig, type ResolvedConfig } from '../src/runner/config.js';
import { STARTER_FILES } from '../src/runner/templates.js';
import { tempHome } from './helpers.js';

// The default name contains the hostname, which is very long on some CI machines.
beforeEach(() => {
  mock.method(os, 'hostname', () => 'dev-box.local');
});
afterEach(() => {
  mock.restoreAll();
});

function shortHost(): string {
  return os.hostname().split('.')[0] ?? '';
}

function writeToml(dir: string, toml: string, name = 'runner.toml'): string {
  const file = path.join(dir, name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, toml);
  return file;
}

function assertConfigError(run: () => void, pattern: RegExp): void {
  assert.throws(run, (err: unknown) => {
    if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
    assert.equal(err instanceof ConfigMissingError, false);
    assert.match(err.message, pattern);
    return true;
  });
}

test('runner config: built-in file resolves name, cwd from the start folder, label and command', (t: TestContext) => {
  const start = tempHome(t);
  const work = path.join(start, 'work');
  const nested = path.join(start, 'nested');
  fs.mkdirSync(work, { recursive: true });
  fs.mkdirSync(nested, { recursive: true });
  // cwd is resolved from the start folder. A work/ directory next to the config file must not be required.
  assert.equal(fs.existsSync(path.join(nested, 'work')), false);

  const file = writeToml(nested, `agent = "claude"
args = ["--permission-mode", "acceptEdits"]
name = "{host}-{folder}-{agent}"
labels = ["local", "edit"]
cwd = "work"
timeout_minutes = 90
`);
  const config = loadConfig(file, start);
  const realWork = fs.realpathSync(work);
  const folder = path.basename(realWork);

  assert.equal(config.filePath, fs.realpathSync(file));
  assert.equal(config.cwd, realWork);
  assert.equal(config.kind, 'builtin');
  assert.equal(config.agent, 'claude');
  assert.deepEqual(config.args, ['--permission-mode', 'acceptEdits']);
  assert.equal(config.command, null);
  assert.equal(config.name, `${shortHost()}-${folder}-claude`);
  assert.equal(config.configName, config.name);
  assert.deepEqual(config.labels, ['local', 'edit']);
  assert.equal(config.timeoutMinutes, 90);
  assert.equal(config.agentLabel, 'Claude Code');
  assert.equal(config.commandName, 'claude');
});

test('runner config: omitted fields use the built-in defaults', (t: TestContext) => {
  const start = tempHome(t);
  const file = writeToml(start, 'agent = "codex"\n');
  const config = loadConfig(file, start);
  const folder = path.basename(fs.realpathSync(start));

  assert.equal(config.kind, 'builtin');
  assert.equal(config.agent, 'codex');
  assert.deepEqual(config.args, []);
  assert.equal(config.command, null);
  assert.equal(config.name, `${shortHost()}-codex-${folder}`);
  assert.equal(config.configName, config.name);
  assert.deepEqual(config.labels, []);
  assert.equal(config.timeoutMinutes, 120);
  assert.equal(config.cwd, fs.realpathSync(start));
  assert.equal(config.agentLabel, 'Codex');
  assert.equal(config.commandName, 'codex');
});

test('runner config: cursor label and command name', (t: TestContext) => {
  const start = tempHome(t);
  const file = writeToml(start, `agent = "cursor"
args = ["--force"]
`);
  const config = loadConfig(file, start);
  const folder = path.basename(fs.realpathSync(start));

  assert.equal(config.agent, 'cursor');
  assert.deepEqual(config.args, ['--force']);
  assert.equal(config.agentLabel, 'Cursor');
  assert.equal(config.commandName, 'cursor-agent');
  assert.equal(config.name, `${shortHost()}-cursor-${folder}`);
});

test('runner config: custom file resolves command, name placeholders, label and command name', (t: TestContext) => {
  const start = tempHome(t);
  const work = path.join(start, 'work');
  fs.mkdirSync(work, { recursive: true });
  const file = writeToml(start, `command = ["bin/my-agent", "--message", "{prompt}"]
name = "{host}-{folder}-{agent}"
labels = ["custom"]
cwd = "work"
timeout_minutes = 15
`);
  const config = loadConfig(file, start);
  const folder = path.basename(fs.realpathSync(work));

  assert.equal(config.kind, 'custom');
  assert.equal(config.agent, null);
  assert.deepEqual(config.args, []);
  assert.deepEqual(config.command, ['bin/my-agent', '--message', '{prompt}']);
  assert.equal(config.name, `${shortHost()}-${folder}-my-agent`);
  assert.equal(config.configName, config.name);
  assert.deepEqual(config.labels, ['custom']);
  assert.equal(config.timeoutMinutes, 15);
  assert.equal(config.cwd, fs.realpathSync(work));
  assert.equal(config.agentLabel, 'my-agent');
  assert.equal(config.commandName, 'my-agent');
});

test('runner config: rejects agent and command together, and neither', (t: TestContext) => {
  const start = tempHome(t);
  const both = writeToml(start, `agent = "claude"
command = ["my-agent"]
`);
  assertConfigError(() => loadConfig(both, start), /Use either agent or command, not both\./);

  const neither = writeToml(start, 'name = "box"\n');
  assertConfigError(
    () => loadConfig(neither, start),
    /Set agent = "claude" \(or codex, cursor\), or command = \[\.\.\.\] for any other CLI\./,
  );
});

test('runner config: unknown key suggests a close match', (t: TestContext) => {
  const start = tempHome(t);
  const file = writeToml(start, 'agnt = "claude"\n');
  assertConfigError(() => loadConfig(file, start), /unknown field "agnt"; did you mean "agent"\?/);
});

test('runner config: {prompt} must be one exact command argument, never an args entry', (t: TestContext) => {
  const start = tempHome(t);
  const inside = writeToml(start, 'command = ["my-agent", "run {prompt} now"]\n');
  assertConfigError(
    () => loadConfig(inside, start),
    /"\{prompt\}" inside a longer argument is not allowed; must be an exact argument/,
  );

  const twice = writeToml(start, 'command = ["my-agent", "{prompt}", "{prompt}"]\n');
  assertConfigError(
    () => loadConfig(twice, start),
    /command can contain at most one exact "\{prompt\}" argument/,
  );

  const inArgs = writeToml(start, `agent = "claude"
args = ["{prompt}"]
`);
  assertConfigError(() => loadConfig(inArgs, start), /args cannot contain \{prompt\}/);
});

test('runner config: timeout_minutes must be an integer from 1 to 1440', (t: TestContext) => {
  const start = tempHome(t);
  const file = path.join(start, 'runner.toml');
  for (const value of [1, 1440]) {
    fs.writeFileSync(file, `agent = "claude"\ntimeout_minutes = ${value}\n`);
    const config: ResolvedConfig = loadConfig(file, start);
    assert.equal(config.timeoutMinutes, value);
  }
  for (const value of ['0', '1441', '1.5', 'false', '"30"']) {
    fs.writeFileSync(file, `agent = "claude"\ntimeout_minutes = ${value}\n`);
    assertConfigError(
      () => loadConfig(file, start),
      /timeout_minutes must be an integer between 1 and 1440/,
    );
  }
});

test('runner config: labels cannot have more than 20 items', (t: TestContext) => {
  const start = tempHome(t);
  const file = path.join(start, 'runner.toml');
  const toml = (count: number): string => {
    const items = Array.from({ length: count }, (_, i) => `"l${i}"`);
    return `agent = "claude"\nlabels = [${items.join(', ')}]\n`;
  };

  fs.writeFileSync(file, toml(20));
  assert.equal(loadConfig(file, start).labels.length, 20);

  fs.writeFileSync(file, toml(21));
  assertConfigError(() => loadConfig(file, start), /labels cannot have more than 20 items/);
});

test('runner config: a missing file is ConfigMissingError', (t: TestContext) => {
  const start = tempHome(t);
  const missing = path.join(start, 'missing.toml');
  assert.throws(() => loadConfig(missing, start), (err: unknown) => {
    if (!(err instanceof ConfigMissingError)) assert.fail(`expected ConfigMissingError, got ${String(err)}`);
    assert.equal(err.filePath, missing);
    assert.equal(err.message, `No ${missing} here.`);
    return true;
  });

  assert.throws(() => loadConfig(undefined, start), (err: unknown) => {
    if (!(err instanceof ConfigMissingError)) assert.fail(`expected ConfigMissingError, got ${String(err)}`);
    assert.equal(err.filePath, '.specx/runner.toml');
    assert.equal(err.message, 'No .specx/runner.toml here.');
    return true;
  });
});

test('runner config: a long hostname shortens the default name instead of failing', (t: TestContext) => {
  const start = tempHome(t);
  mock.method(os, 'hostname', () => `${'h'.repeat(80)}.local`);

  const config = loadConfig(writeToml(start, 'agent = "claude"\n'), start);
  const folder = path.basename(fs.realpathSync(start));
  assert.equal(config.name.length, 64);
  assert.ok(config.name.startsWith('hhh'));
  assert.ok(config.name.endsWith(`-claude-${folder}`), 'the agent and folder stay readable');

  // A name the user wrote is never changed silently.
  const explicit = writeToml(start, 'agent = "claude"\nname = "{host}"\n', 'explicit.toml');
  assertConfigError(() => loadConfig(explicit, start), /name must be at most 64 characters \(got 80\)/);
});

test('runner config: every starter file is valid', (t: TestContext) => {
  const start = tempHome(t);
  for (const starter of STARTER_FILES) {
    const config = loadConfig(writeToml(start, starter.toml, `${starter.id}.toml`), start);
    assert.equal(config.kind, starter.agent === 'custom' ? 'custom' : 'builtin', starter.id);
  }
  const codex = loadConfig(path.join(start, 'codex-sandbox.toml'), start);
  assert.deepEqual(codex.args, [
    '--sandbox',
    'workspace-write',
    '-c',
    'plugins.specx@redoxsoft.mcp_servers.specx.default_tools_approval_mode="approve"',
  ]);
});
