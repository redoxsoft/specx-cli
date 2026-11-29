import assert from 'node:assert/strict';
import test from 'node:test';
import { buildInvocation, checkAgentConfig } from '../src/runner/agents/index.js';
import { ConfigError, type ResolvedConfig } from '../src/runner/config.js';
import { fakeCtx, makeAgentExecutable, tempHome } from './helpers.js';

function config(overrides: Partial<ResolvedConfig>): ResolvedConfig {
  return {
    filePath: '/cfg/runner.toml',
    cwd: '/work',
    kind: 'builtin',
    agent: 'claude',
    args: [],
    command: null,
    name: 'runner',
    configName: 'runner',
    labels: [],
    timeoutMinutes: 120,
    agentLabel: 'Claude Code',
    commandName: 'claude',
    ...overrides,
  };
}

test('runner agents: claude invocation puts the prompt on stdin', () => {
  const prompt = 'hello from specx';
  const invocation = buildInvocation(
    config({ args: ['--permission-mode', 'acceptEdits'] }),
    prompt,
  );
  assert.equal(invocation.command, 'claude');
  assert.deepEqual(invocation.args, [
    '-p',
    '--output-format',
    'stream-json',
    '--verbose',
    '--permission-mode',
    'acceptEdits',
  ]);
  assert.equal(invocation.stdin, prompt);
});

test('runner agents: codex invocation puts the prompt on stdin', () => {
  const prompt = 'hello from specx';
  const invocation = buildInvocation(
    config({
      agent: 'codex',
      args: ['--sandbox=workspace-write'],
      agentLabel: 'Codex',
      commandName: 'codex',
    }),
    prompt,
  );
  assert.equal(invocation.command, 'codex');
  assert.deepEqual(invocation.args, ['exec', '--json', '--sandbox=workspace-write', '-']);
  assert.equal(invocation.stdin, prompt);
});

test('runner agents: cursor invocation passes the prompt as the last argument', () => {
  const prompt = 'hello from specx';
  const invocation = buildInvocation(
    config({
      agent: 'cursor',
      args: ['--force'],
      agentLabel: 'Cursor',
      commandName: 'cursor-agent',
    }),
    prompt,
  );
  assert.equal(invocation.command, 'cursor-agent');
  assert.deepEqual(invocation.args, ['-p', '--output-format', 'stream-json', '--force', prompt]);
  assert.equal(invocation.stdin, null);
});

test('runner agents: cursor tool events print the call, not the fields next to it', () => {
  const { printable } = buildInvocation(
    config({ agent: 'cursor', agentLabel: 'Cursor', commandName: 'cursor-agent' }),
    'p',
  );
  const event = {
    type: 'tool_call',
    subtype: 'started',
    tool_call: { getMcpToolsToolCall: { args: {} }, hookAdditionalContexts: [], toolCallId: 'x', startedAtMs: '1' },
  };
  assert.deepEqual(printable(JSON.stringify(event)), ['tool   getMcpTools']);
});

test('runner agents: custom invocation with {prompt} puts it in args and closes stdin', () => {
  const prompt = 'hello from specx';
  const invocation = buildInvocation(
    config({
      kind: 'custom',
      agent: null,
      command: ['my-agent', '--message', '{prompt}'],
      agentLabel: 'my-agent',
      commandName: 'my-agent',
    }),
    prompt,
  );
  assert.equal(invocation.command, 'my-agent');
  assert.deepEqual(invocation.args, ['--message', prompt]);
  assert.equal(invocation.stdin, null);
});

test('runner agents: custom invocation without {prompt} puts the prompt on stdin', () => {
  const prompt = 'hello from specx';
  const invocation = buildInvocation(
    config({
      kind: 'custom',
      agent: null,
      command: ['my-agent', '--flag', 'value'],
      agentLabel: 'my-agent',
      commandName: 'my-agent',
    }),
    prompt,
  );
  assert.equal(invocation.command, 'my-agent');
  assert.deepEqual(invocation.args, ['--flag', 'value']);
  assert.equal(invocation.stdin, prompt);
});

test('runner agents: owned flags are rejected as their own argument and as --flag=value', (t) => {
  const home = tempHome(t);
  const ctx = fakeCtx({ homeDir: home, cwd: home, platform: 'linux' }, t);
  const cases: { agent: 'claude' | 'codex' | 'cursor'; args: string[] }[] = [
    { agent: 'claude', args: ['--output-format', 'stream-json'] },
    { agent: 'claude', args: ['--output-format=stream-json'] },
    { agent: 'claude', args: ['-p'] },
    { agent: 'claude', args: ['-p=1'] },
    { agent: 'codex', args: ['--json'] },
    { agent: 'codex', args: ['--json=1'] },
    { agent: 'cursor', args: ['--print', 'true'] },
    { agent: 'cursor', args: ['--print=true'] },
  ];

  for (const item of cases) {
    assert.throws(
      () => checkAgentConfig(ctx, config({ agent: item.agent, args: item.args })),
      (err: unknown) => {
        if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
        assert.equal(
          err.message.includes(`args: "${item.args[0]}" is managed by specx-cli for ${item.agent}`),
          true,
        );
        return true;
      },
    );
  }
});

test('runner agents: a fake PATH without the executable is reported', (t) => {
  const home = tempHome(t);
  const ctx = fakeCtx({ homeDir: home, cwd: home, tempBinDir: home }, t);

  assert.throws(
    () => checkAgentConfig(ctx, config({ args: [] })),
    (err: unknown) => {
      if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
      assert.match(err.message, /claude isn't on your PATH\. Install it, or point command at it\./);
      return true;
    },
  );

  assert.throws(
    () => checkAgentConfig(ctx, config({
      kind: 'custom',
      agent: null,
      command: ['my-agent', '--flag'],
      agentLabel: 'my-agent',
      commandName: 'my-agent',
    })),
    (err: unknown) => {
      if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
      assert.match(err.message, /my-agent isn't on your PATH\. Install it, or point command at it\./);
      return true;
    },
  );
});

test('runner agents: an executable file on the fake PATH is accepted', (t) => {
  const home = tempHome(t);
  const ctx = fakeCtx({ homeDir: home, cwd: home, tempBinDir: home }, t);
  makeAgentExecutable(home, 'claude', ctx.platform);
  makeAgentExecutable(home, 'codex', ctx.platform);
  makeAgentExecutable(home, 'cursor-agent', ctx.platform);
  makeAgentExecutable(home, 'my-agent', ctx.platform);

  checkAgentConfig(ctx, config({ args: ['--permission-mode', 'acceptEdits'] }));
  checkAgentConfig(ctx, config({
    agent: 'codex',
    args: ['--sandbox=workspace-write'],
    agentLabel: 'Codex',
    commandName: 'codex',
  }));
  checkAgentConfig(ctx, config({
    agent: 'cursor',
    args: ['--force'],
    agentLabel: 'Cursor',
    commandName: 'cursor-agent',
  }));
  checkAgentConfig(ctx, config({
    kind: 'custom',
    agent: null,
    command: ['my-agent', '--flag'],
    agentLabel: 'my-agent',
    commandName: 'my-agent',
  }));
});

test('runner agents: printable does not throw on junk', () => {
  const junk = ['', '{', 'null', '[]', '{}', '{"type":"assistant"}', '{"message":{}}', '{"type":"tool_call"}'];
  const builtins = [
    config({}),
    config({ agent: 'codex', agentLabel: 'Codex', commandName: 'codex' }),
    config({ agent: 'cursor', agentLabel: 'Cursor', commandName: 'cursor-agent' }),
  ];
  for (const item of builtins) {
    const printable = buildInvocation(item, 'prompt').printable;
    for (const line of junk) {
      const printed = printable(line);
      assert.ok(Array.isArray(printed));
      for (const entry of printed) assert.equal(typeof entry, 'string');
    }
    assert.deepEqual(printable(''), ['']);
    assert.deepEqual(printable('{'), ['{']);
    assert.deepEqual(printable('null'), []);
    assert.deepEqual(printable('[]'), []);
  }

  const custom = buildInvocation(config({
    kind: 'custom',
    agent: null,
    command: ['my-agent'],
    agentLabel: 'my-agent',
    commandName: 'my-agent',
  }), 'prompt').printable;
  for (const line of junk) {
    assert.deepEqual(custom(line), [line]);
  }
});

test('runner agents: claude printable formats an assistant message, a SpecX tool call, and a result', () => {
  const printable = buildInvocation(config({}), 'prompt').printable;
  const assistant = JSON.stringify({
    type: 'assistant',
    message: {
      content: [
        { type: 'text', text: 'Hello from Claude' },
        {
          type: 'tool_use',
          name: 'mcp__plugin_specx_specx__pipeline_iterator_next',
          input: {},
        },
      ],
    },
  });
  assert.deepEqual(printable(assistant), [
    'agent  Hello from Claude',
    'tool   specx · pipeline_iterator_next',
  ]);
  assert.deepEqual(printable(JSON.stringify({ type: 'result', subtype: 'success' })), [
    'done   success',
  ]);
});
