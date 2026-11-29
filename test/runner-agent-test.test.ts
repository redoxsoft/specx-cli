import assert from 'node:assert/strict';
import test from 'node:test';
import { isCheckProgress, isSignInFailure, readVerdict, signInSteps } from '../src/runner/agent-test.js';

const ECHOED_TEMPLATE = [
  'If the call works, reply with exactly one line: SPECX_OK <number of workspaces it returned>',
  "If you can't call it (no SpecX tools, a permission prompt or refusal, or SpecX needs you to sign in), reply with exactly one line: SPECX_FAIL <short reason>",
].join('\n');

test('runner agent-test: SPECX_OK 3', () => {
  assert.deepEqual(readVerdict('SPECX_OK 3'), { kind: 'ok', workspaces: 3 });
});

test('runner agent-test: SPECX_OK 0', () => {
  assert.deepEqual(readVerdict('SPECX_OK 0'), { kind: 'ok', workspaces: 0 });
});

test('runner agent-test: SPECX_FAIL reason', () => {
  assert.deepEqual(readVerdict('SPECX_FAIL reason'), { kind: 'fail', reason: 'reason' });
});

test('runner agent-test: a marker inside a JSON string', () => {
  const ok = JSON.stringify({
    type: 'assistant',
    message: { content: [{ type: 'text', text: 'SPECX_OK 3' }] },
  });
  assert.deepEqual(readVerdict(ok), { kind: 'ok', workspaces: 3 });

  const fail = JSON.stringify({ type: 'result', result: 'SPECX_FAIL not signed in' });
  assert.deepEqual(readVerdict(fail), { kind: 'fail', reason: 'not signed in' });
});

test('runner agent-test: the echoed template line is not a failure reason', () => {
  assert.deepEqual(readVerdict('SPECX_FAIL <short reason>'), { kind: 'unknown' });
  assert.deepEqual(readVerdict(ECHOED_TEMPLATE), { kind: 'unknown' });
  assert.deepEqual(readVerdict(`${ECHOED_TEMPLATE}\nSPECX_FAIL no tools`), {
    kind: 'fail',
    reason: 'no tools',
  });
});

test('runner agent-test: no marker', () => {
  assert.deepEqual(readVerdict(''), { kind: 'unknown' });
  assert.deepEqual(readVerdict('the agent printed a summary and stopped'), { kind: 'unknown' });
});

test('runner agent-test: sign-in failures are told apart from other failures', () => {
  for (const reason of ['SpecX MCP needs sign-in', 'not signed in', 'needsAuth', 'requires authentication', 'HTTP 401', 'please log in']) {
    assert.equal(isSignInFailure(reason), true, reason);
  }
  for (const reason of ['no SpecX tools available', 'MCP tool call requires approval', 'permission prompt', 'connection refused', 'author field missing']) {
    assert.equal(isSignInFailure(reason), false, reason);
  }
  assert.deepEqual(signInSteps('codex', 'Codex', '~/p'), ['Run: codex mcp login specx']);
  assert.match(signInSteps('cursor', 'Cursor', '~/p').join('\n'), /^Run cursor-agent in ~\/p\nType \/mcp list, /);
});

test('runner agent-test: the marker and the agent\'s own "done" are not shown as progress', () => {
  for (const line of ['agent  SPECX_FAIL no tools', 'agent  SPECX_OK 3', 'SPECX_OK 3', 'done   success']) {
    assert.equal(isCheckProgress(line), false, line);
  }
  for (const line of ['agent  Looking for SpecX', 'tool   specx · workspace_list', 'error  failed']) {
    assert.equal(isCheckProgress(line), true, line);
  }
});
