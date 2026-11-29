import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { ConfigError } from '../src/runner/config.js';
import {
  getRunner,
  getServer,
  readCredentials,
  removeRunner,
  removeServer,
  setRunner,
  setServer,
  type ServerEntry,
} from '../src/runner/credentials.js';
import { fakeCtx, tempHome } from './helpers.js';

const API_A = 'https://specx.example';
const API_B = 'https://other.example';
const SECRET = 'srk_DoNotLeakThisCredential99';

function entry(runners: ServerEntry['runners'] = {}): ServerEntry {
  return {
    credential: SECRET,
    computerId: 'computer-1',
    ownerEmail: 'dev@example.com',
    runners,
  };
}

function credentialsPath(home: string): string {
  return path.join(home, '.redoxsoft', 'specx', 'runner-credentials.json');
}

test('runner credentials: default path, modes, and set/get/remove of server and runner entries', (t) => {
  const home = tempHome(t);
  const ctx = fakeCtx({ homeDir: home, cwd: home }, t);
  const file = credentialsPath(home);

  assert.equal(getServer(ctx, API_A), null);
  assert.equal(fs.existsSync(file), false);

  setServer(ctx, API_A, entry());
  setServer(ctx, API_B, entry());
  assert.equal(file, path.join(home, '.redoxsoft', 'specx', 'runner-credentials.json'));
  assert.equal(fs.existsSync(file), true);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }

  assert.deepEqual(getServer(ctx, API_A), entry());
  setRunner(ctx, API_A, 'alpha', { runnerId: 'runner-a', configName: 'alpha' });
  setRunner(ctx, API_A, 'beta', { runnerId: 'runner-b', configName: 'beta' });
  assert.deepEqual(getRunner(ctx, API_A, 'alpha'), { runnerId: 'runner-a', configName: 'alpha' });
  assert.deepEqual(getRunner(ctx, API_A, 'beta'), { runnerId: 'runner-b', configName: 'beta' });

  removeRunner(ctx, API_A, 'alpha');
  assert.equal(getRunner(ctx, API_A, 'alpha'), null);
  assert.deepEqual(getRunner(ctx, API_A, 'beta'), { runnerId: 'runner-b', configName: 'beta' });
  assert.equal(getServer(ctx, API_A)?.credential, SECRET);

  removeServer(ctx, API_A);
  assert.equal(getServer(ctx, API_A), null);
  assert.equal(getRunner(ctx, API_A, 'beta'), null);
  assert.deepEqual(getServer(ctx, API_B), entry());

  removeServer(ctx, API_B);
  assert.equal(getServer(ctx, API_B), null);
  assert.deepEqual(readCredentials(ctx), { version: 1, servers: {} });
});

test('runner credentials: a corrupt file errors without the credential', (t) => {
  const home = tempHome(t);
  const ctx = fakeCtx({ homeDir: home, cwd: home }, t);
  const file = credentialsPath(home);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({
    version: 1,
    servers: { [API_A]: { credential: SECRET } },
  }, null, 2)}\n`);

  assert.throws(() => getServer(ctx, API_A), (err: unknown) => {
    if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
    assert.equal(err.message, `Corrupt credentials file: ${file}`);
    assert.equal(err.message.includes(SECRET), false);
    return true;
  });

  fs.writeFileSync(file, `{not json ${SECRET}`);
  assert.throws(() => readCredentials(ctx), (err: unknown) => {
    if (!(err instanceof ConfigError)) assert.fail(`expected ConfigError, got ${String(err)}`);
    assert.match(err.message, /Corrupt credentials file:/);
    assert.equal(err.message.includes(SECRET), false);
    return true;
  });
});

test('runner credentials: SPECX_HOME moves the folder', (t) => {
  const home = tempHome(t);
  const custom = path.join(home, 'custom-specx');
  const ctx = fakeCtx({ homeDir: home, cwd: home, env: { SPECX_HOME: custom } }, t);

  setServer(ctx, API_A, entry());

  const file = path.join(custom, 'runner-credentials.json');
  assert.equal(fs.existsSync(file), true);
  assert.equal(fs.existsSync(credentialsPath(home)), false);
  assert.equal(getServer(ctx, API_A)?.computerId, 'computer-1');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
  }
});
