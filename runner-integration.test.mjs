import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { after, before, test } from 'node:test';

import { createStore } from './state.mjs';
import { createUniBotService } from './server.mjs';

const HERE = new URL('.', import.meta.url).pathname;
let dir;
let state;
let service;
let port;
let calls;

const fakeRunner = {
  async ask({ botId, question }) {
    calls.push({ kind: 'ask', botId, question });
    if (calls.length > 1) return { ok: false, status: 'running' };
    return {
      ok: true,
      answer: 'R_th = 4.2 Ω',
      citations: [{ path: '48521_Electrical/markdown/wk07.md', locator: '84' }],
      grounded: true,
      sessionID: 'sess-test',
    };
  },
  async fork({ botId }) {
    calls.push({ kind: 'fork', botId });
    return { ok: true, sessionID: 'sess-fork' };
  },
  sessions() { return { conductor: 'sess-test' }; },
};

before(async () => {
  dir = await mkdtemp(join(tmpdir(), 'unibot-integration-'));
  process.env.UNIBOT_STATE_DIR = dir;
  state = createStore();
  service = createUniBotService({ state, runner: fakeRunner, universityRoot: dir });
  await new Promise((ok) => service.server.listen(0, '127.0.0.1', ok));
  port = service.server.address().port;
});

after(async () => {
  if (service) await service.close();
  if (dir) await rm(dir, { recursive: true, force: true });
});

test('runner-backed ask returns grounded answer through the frozen shape', async () => {
  calls = [];
  const res = await fetch(`http://127.0.0.1:${port}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'what is R_th?', botId: 'conductor', holder: 'test' }),
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.grounded, true);
  assert.equal(body.citations[0].locator, '84');
  assert.equal(calls[0].botId, 'conductor');
});

test('concurrent turn is refused with 409, brief and doctor stay deterministic', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/ask`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'again', botId: 'frontend' }),
  });
  assert.equal(res.status, 409);
  assert.equal((await res.json()).error, 'running');

  const health = await fetch(`http://127.0.0.1:${port}/api/health`);
  assert.equal((await health.json()).status, 'ok');
});

test('state routes expose changes and drift verify', async () => {
  const changes = await fetch(`http://127.0.0.1:${port}/api/changes`);
  const body = await changes.json();
  assert.equal(Array.isArray(body.entries), true);
  assert.equal(typeof body.nextCursor, 'number');

  const verify = await fetch(`http://127.0.0.1:${port}/api/verify`);
  const report = await verify.json();
  assert.equal(report.ok, true);
  assert.deepEqual(report.drift, []);
});

test('fork endpoint returns a session when the runner is enabled', async () => {
  const res = await fetch(`http://127.0.0.1:${port}/api/fork`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ botId: 'copy', holder: 'test' }),
  });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).sessionID, 'sess-fork');
});

test('committer verify exits cleanly with no artifacts', async () => {
  const child = spawn(process.execPath, [join(HERE, 'committer.mjs'), 'verify'], {
    env: { ...process.env, UNIBOT_STATE_DIR: dir, UNIBOT_REPO: dir },
    cwd: HERE,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const code = await new Promise((ok) => child.on('close', ok));
  assert.equal(code, 0);
});
