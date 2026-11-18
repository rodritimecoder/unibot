import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startService, LOOPBACK_HOST } from './server.mjs';

/* Fake CLI: no real Canvas, network, or uni subprocess is ever spawned.
   It emits the same JSON shapes the real uni CLI produces. */
const FAKE_CLI_SOURCE = [
  '#!/usr/bin/env node',
  'const fs = require("node:fs");',
  'const args = process.argv.slice(2);',
  'const cmd = args[0];',
  'if (cmd === "ask") {',
  '  const q = args[1] || "";',
  '  if (/zzz-nomatch/.test(q)) {',
  '    process.stdout.write(JSON.stringify({ answer: "", citations: [], has_evidence: false }));',
  '  } else {',
  '    process.stdout.write(JSON.stringify({',
  '      answer: "Local ICM evidence: R_th = 4.2 Ω.",',
  '      citations: [{ relpath: "48521_Electrical/markdown/wk07.md", line: 84, timestamp: null, quote: "R_th = 4.2 Ω" }],',
  '      has_evidence: true',
  '    }));',
  '  }',
  '} else if (cmd === "brief") {',
  '  const i = args.indexOf("--fixture");',
  '  if (i >= 0) process.stdout.write(fs.readFileSync(args[i + 1], "utf8"));',
  '  else process.stdout.write(JSON.stringify({ status: "OK", fetched_at: "2026-11-19T07:30:00+11:00", actions: [] }));',
  '} else if (cmd === "doctor") {',
  '  process.stdout.write(JSON.stringify({',
  '    summary: { status: "ok" },',
  '    checks: [',
  '      { name: "canvas_auth", status: "ok", message: "authenticated token=FAKE_CANVAS_TOKEN_1234 passcode=123456", detail: { auth: "ok" } },',
  '      { name: "course_map", status: "ok", message: "course map ok" }',
  '    ]',
  '  }));',
  '} else { process.stderr.write("unknown command"); process.exit(2); }',
  ''
].join('\n');

const BRIEF_FIXTURE = {
  status: 'OK',
  fetched_at: '2026-11-19T07:30:00+11:00',
  brief_path: 'inbox/2026-11-19-brief.md',
  actions: [
    { when: '2026-11-25T09:00:00+11:00', course: '12131', title: 'cornell sheet review', url: 'canvas:6' },
    { when: '2026-11-20T09:00:00+11:00', course: '48521', title: 'week 07 problem sheet', url: 'canvas:1' },
    { when: '2026-11-20T09:00:00+11:00', course: '48521', title: 'week 07 problem sheet', url: 'canvas:1' },
    { when: '2026-11-21T09:00:00+11:00', course: '48521', title: 'thevenin lab prep', url: 'canvas:2' },
    { when: '2026-11-22T09:00:00+11:00', course: '38321', title: 'assignment 2 draft', url: 'canvas:3' },
    { when: '2026-11-24T09:00:00+11:00', course: '48521', title: 'wk07 lecture keyframes', url: 'canvas:4' },
    { when: '2026-11-26T09:00:00+11:00', course: '12131', title: 'far future extra', url: 'canvas:7' }
  ]
};

let directory;
let service;
let port;
let base;

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'unibot-test-'));
  const fakeCli = join(directory, 'fake-cli.cjs');
  const fixturePath = join(directory, 'brief.json');
  await writeFile(fakeCli, FAKE_CLI_SOURCE);
  await writeFile(fixturePath, JSON.stringify(BRIEF_FIXTURE));
  process.env.UNIBOT_CLI_FAKE = fakeCli;
  service = await startService({ port: 0 });
  port = service.server.address().port;
  base = `http://${LOOPBACK_HOST}:${port}`;
});

after(async () => {
  if (service) await service.close();
  delete process.env.UNIBOT_CLI_FAKE;
  if (directory) await rm(directory, { recursive: true, force: true });
});

async function api(path, method = 'GET', payload) {
  const options = { method, headers: {} };
  if (payload !== undefined) {
    options.headers['content-type'] = 'application/json';
    options.body = JSON.stringify(payload);
  }
  const response = await fetch(base + path, options);
  let data = null;
  try { data = await response.json(); } catch { /* noop */ }
  return { status: response.status, data };
}

function rawGet(path) {
  return new Promise((ok, bad) => {
    const req = httpRequest({ host: LOOPBACK_HOST, port, path, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => ok({ status: res.statusCode, body }));
    });
    req.on('error', bad);
    req.end();
  });
}

test('GET /api/health -> {status:"ok"}', async () => {
  const result = await api('/api/health');
  assert.equal(result.status, 200);
  assert.deepEqual(result.data, { status: 'ok' });
});

test('POST /api/ask -> citations shape and grounded flag', async () => {
  const grounded = await api('/api/ask', 'POST', { question: 'what is thevenin R_th?' });
  assert.equal(grounded.status, 200);
  assert.equal(grounded.data.grounded, true);
  assert.equal(typeof grounded.data.answer, 'string');
  assert.ok(Array.isArray(grounded.data.citations));
  assert.ok(grounded.data.citations.length > 0);
  for (const citation of grounded.data.citations) {
    assert.deepEqual(Object.keys(citation).sort(), ['locator', 'path']);
    assert.equal(typeof citation.path, 'string');
    assert.equal(typeof citation.locator, 'string');
  }

  const empty = await api('/api/ask', 'POST', { question: 'zzz-nomatch' });
  assert.equal(empty.status, 200);
  assert.equal(empty.data.grounded, false);
  assert.deepEqual(empty.data.citations, []);
  assert.equal(empty.data.answer, 'no local evidence found — check Canvas?');
});

test('POST /api/brief -> caps at 5, deduplicates, orders by due date', async () => {
  const result = await api('/api/brief', 'POST', { fixture: join(directory, 'brief.json') });
  assert.equal(result.status, 200);
  assert.equal(result.data.status, 'FRESH');
  assert.equal(result.data.actions.length, 5);
  const dues = result.data.actions.map((action) => {
    assert.deepEqual(Object.keys(action).sort(), ['course', 'due', 'source', 'title']);
    return action.due;
  });
  assert.deepEqual(dues, [...dues].sort());
  assert.equal(new Set(dues.map((due, index) => due + '|' + result.data.actions[index].title)).size, 5);
});

test('POST /api/doctor -> strips secret-looking values', async () => {
  const result = await api('/api/doctor', 'POST', {});
  assert.equal(result.status, 200);
  assert.equal(result.data.status, 'OK');
  assert.equal(result.data.authOk, true);
  assert.ok(Array.isArray(result.data.checks));
  const raw = JSON.stringify(result.data);
  assert.ok(!raw.includes('FAKE_CANVAS_TOKEN_1234'));
  assert.ok(!raw.includes('998877'));
  assert.ok(raw.includes('[REDACTED]'));
});

test('POST /api/ask -> oversized question and oversized body rejected', async () => {
  const longQuestion = await api('/api/ask', 'POST', { question: 'x'.repeat(501) });
  assert.equal(longQuestion.status, 400);

  const response = await fetch(base + '/api/ask', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ question: 'q', pad: 'y'.repeat(9000) })
  });
  assert.equal(response.status, 413);
});

test('unknown endpoint -> 404, and path traversal is refused', async () => {
  const unknown = await api('/api/does-not-exist');
  assert.equal(unknown.status, 404);
  const traversal = await rawGet('/..%2fREADME.md');
  assert.equal(traversal.status, 404);
});

test('server binds 127.0.0.1 only', () => {
  assert.equal(LOOPBACK_HOST, '127.0.0.1');
  assert.equal(service.server.address().address, '127.0.0.1');
});
