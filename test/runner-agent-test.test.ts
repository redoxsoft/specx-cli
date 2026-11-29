import assert from 'node:assert/strict';
import test from 'node:test';
import { readVerdict } from '../src/runner/agent-test.js';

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
