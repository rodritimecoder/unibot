/* uni-bot — loopback-only HTTP bridge.
   Dependency-free. Spawns the existing `uni` CLI with argument arrays (no shell).
   Binds 127.0.0.1 only. No credentials or passcodes in responses or logs. */

import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createStore } from './state.mjs';
import { createRunner } from './runner.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const LOOPBACK_HOST = '127.0.0.1';
const DEFAULT_PORT = 18_766;
const MAX_BODY_BYTES = 8_192;
const MAX_QUESTION_CHARS = 500;
const CLI_TIMEOUT_MS = 10_000;
const UNI_PY = '/home/rodri/University/_tools/uni.py';
const UNIVERSITY_ROOT = '/home/rodri/University';
const REDACTED = '[REDACTED]';
const NO_EVIDENCE = 'no local evidence found — check Canvas?';
const BOT_IDS = new Set(['conductor', 'frontend', 'copy', 'tests']);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.map': 'application/json; charset=utf-8',
};

function json(response, value, status = 200) {
  const body = JSON.stringify(value);
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
    'x-content-type-options': 'nosniff',
  });
  response.end(body);
}

async function requestBody(request) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES)
      throw Object.assign(new Error('request body is too large'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sanitize(value) {
  return String(value ?? '')
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1' + REDACTED)
    .replace(/\bsk-[A-Za-z0-9]{8,}\b/gi, REDACTED)
    .replace(/\b(api[_-]?key|token|passcode|password|secret|authorization)\s*[:=]\s*["']?[^\s"',;}\]]+/gi, '$1=' + REDACTED)
    .replace(/\b[0-9a-f]{24,}\b/gi, REDACTED)
    .replace(/\b\d{6,}\b/g, REDACTED);
}

function runCommand(command, args, timeoutMs = CLI_TIMEOUT_MS) {
  return new Promise((resolveRun) => {
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      return resolveRun({ ok: false, code: null, stdout: '', stderr: '', reason: error.message });
    }
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      try { child.kill('SIGTERM'); } catch { /* already gone */ }
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk;
      if (stdout.length > 1_000_000) try { child.kill('SIGTERM'); } catch { /* noop */ }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (stderr.length > 200_000) try { child.kill('SIGTERM'); } catch { /* noop */ }
    });
    child.on('error', (error) => {
      clearTimeout(timer);
      resolveRun({ ok: false, code: null, stdout, stderr, reason: error.message });
    });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const reason = timedOut
        ? 'timed out'
        : (signal ? 'signal ' + signal : (code === 0 ? null : 'exit ' + code));
      resolveRun({ ok: code === 0 && !timedOut, code, signal, stdout, stderr, reason });
    });
  });
}

function runCli(args, deps = {}) {
  const fake = deps.cliFake || process.env.UNIBOT_CLI_FAKE;
  if (fake)
    return runCommand(process.execPath, [fake, ...args], deps.timeoutMs || CLI_TIMEOUT_MS);
  return runCommand('python3', [deps.uniPy || UNI_PY, ...args], deps.timeoutMs || CLI_TIMEOUT_MS);
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

function hhmm(value) {
  const text = String(value ?? '');
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(text)) return text.slice(11, 16);
  return new Date().toTimeString().slice(0, 5);
}

function normalizeDue(value) {
  const text = String(value ?? '').trim();
  return /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : text;
}

/* ── /api/ask ─────────────────────────────────────────────────────── */

function normalizeAsk(payload, question) {
  const citations = [];
  for (const cite of Array.isArray(payload?.citations) ? payload.citations : []) {
    if (!cite || typeof cite !== 'object') continue;
    const path = String(cite.path ?? cite.relpath ?? '').trim();
    const locator = String(cite.locator ?? cite.line ?? cite.timestamp ?? '').trim();
    if (!path && !locator) continue;
    citations.push({ path: sanitize(path), locator: sanitize(locator) });
  }
  const rawGrounded = payload?.grounded ?? payload?.has_evidence;
  const grounded = citations.length > 0 &&
    (rawGrounded === undefined ? true : Boolean(rawGrounded));
  return {
    answer: grounded ? sanitize(String(payload?.answer ?? '').trim()) || question : NO_EVIDENCE,
    citations,
    grounded,
  };
}

async function askViaRg(question, deps) {
  const tokens = [...new Set((question.toLowerCase().match(/[a-z0-9_]{4,}/g) || []))].slice(0, 6);
  if (!tokens.length) return { answer: NO_EVIDENCE, citations: [], grounded: false };
  const root = deps.universityRoot || UNIVERSITY_ROOT;
  const run = await runCommand('rg',
    ['-n', '-i', '--max-count', '5', '-e', tokens.join('|'), '-g', '*.md', '-g', '*.txt', root],
    deps.timeoutMs || CLI_TIMEOUT_MS);
  if (!run.ok || !run.stdout) return { answer: NO_EVIDENCE, citations: [], grounded: false };
  const citations = [];
  const seen = new Set();
  for (const line of run.stdout.split(/\r?\n/)) {
    const match = line.match(/^(.+?):(\d+):/);
    if (!match) continue;
    let path = match[1];
    if (path.startsWith(root + sep)) path = path.slice(root.length + 1);
    const key = path + ':' + match[2];
    if (seen.has(key)) continue;
    seen.add(key);
    citations.push({ path: sanitize(path), locator: match[2] });
    if (citations.length >= 10) break;
  }
  if (!citations.length) return { answer: NO_EVIDENCE, citations: [], grounded: false };
  return {
    answer: `Local ICM evidence: ${citations.length} match(es) under ${root}.`,
    citations,
    grounded: true,
  };
}

async function handleAsk(request, response, deps) {
  let raw;
  try { raw = await requestBody(request); }
  catch (error) { return json(response, { error: error.message }, error.status || 413); }
  const payload = parseJson(raw);
  if (!payload || typeof payload.question !== 'string')
    return json(response, { error: 'question is required' }, 400);
  const question = payload.question.trim();
  if (!question) return json(response, { error: 'question is required' }, 400);
  if (question.length > MAX_QUESTION_CHARS)
    return json(response, { error: `question exceeds ${MAX_QUESTION_CHARS} characters` }, 400);

  if (deps.runner) {
    const botId = BOT_IDS.has(payload.botId) ? payload.botId : 'conductor';
    const holder = typeof payload.holder === 'string' && payload.holder.length <= 64
      ? sanitize(payload.holder) : 'web';
    const result = await deps.runner.ask({ botId, question, holder });
    if (!result.ok && result.status === 'running')
      return json(response, { error: 'running', botId, holder }, 409);
    if (!result.ok) return json(response, { error: 'runner unavailable', botId }, 502);
    return json(response, normalizeAsk(result, question));
  }

  const run = await runCli(['ask', question, '--json'], deps);
  if (!run.ok) return json(response, await askViaRg(question, deps));
  return json(response, normalizeAsk(parseJson(run.stdout), question));
}

/* ── /api/brief ───────────────────────────────────────────────────── */

function unavailableBrief(reason) {
  return {
    status: 'UNAVAILABLE',
    fetchedAt: hhmm(),
    actions: [],
    reason: sanitize(reason),
  };
}

function normalizeBrief(payload) {
  const statuses = {
    OK: 'FRESH', FRESH: 'FRESH', STALE: 'STALE',
    AUTH_EXPIRED: 'AUTH_EXPIRED', 401: 'AUTH_EXPIRED', 403: 'AUTH_EXPIRED',
    UNAVAILABLE: 'UNAVAILABLE',
  };
  const key = String(payload?.status ?? '').toUpperCase();
  const status = statuses[key] || 'UNAVAILABLE';
  const actions = [];
  const seen = new Set();
  for (const action of Array.isArray(payload?.actions) ? payload.actions : []) {
    if (!action || typeof action !== 'object') continue;
    const due = normalizeDue(action.due ?? action.when ?? action.when_local);
    const course = String(action.course ?? '').trim();
    const title = String(action.title ?? action.assignment ?? '').trim();
    const source = String(action.source ?? action.url ?? action.ref ?? action.sub ?? '').trim();
    if (!due && !title) continue;
    const dedupeKey = JSON.stringify([due, course, title, source]);
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    actions.push({
      due: sanitize(due),
      course: sanitize(course),
      title: sanitize(title),
      source: sanitize(source),
    });
  }
  actions.sort((left, right) => String(left.due).localeCompare(String(right.due)));
  return {
    status,
    fetchedAt: hhmm(payload?.fetched_at || payload?.stale_fetched_at || payload?.fetchedAt),
    actions: actions.slice(0, 5),
  };
}

async function handleBrief(request, response, deps) {
  let raw;
  try { raw = await requestBody(request); }
  catch (error) { return json(response, { error: error.message }, error.status || 413); }
  const payload = raw.trim() ? parseJson(raw) : {};
  if (raw.trim() && !payload)
    return json(response, { error: 'invalid JSON' }, 400);

  const args = ['brief', '--json'];
  if (payload && payload.fixture !== undefined) {
    const fixture = payload.fixture;
    if (typeof fixture !== 'string' || !fixture.trim() || fixture.includes('\0'))
      return json(response, { error: 'fixture must be a path string' }, 400);
    args.splice(1, 0, '--fixture', fixture);
  }
  const run = await runCli(args, deps);
  if (!run.ok) return json(response, unavailableBrief('uni brief failed: ' + run.reason));
  const parsed = parseJson(run.stdout);
  if (!parsed) return json(response, unavailableBrief('uni brief returned no machine-readable result'));
  return json(response, normalizeBrief(parsed));
}

/* ── /api/doctor ──────────────────────────────────────────────────── */

function normalizeDoctor(payload) {
  const checks = (Array.isArray(payload?.checks) ? payload.checks : []).map((check) => {
    const parts = [check?.detail, check?.message]
      .filter((part) => part !== undefined && part !== null)
      .map((part) => (typeof part === 'object' ? JSON.stringify(part) : String(part)));
    return {
      name: sanitize(String(check?.name ?? 'check')),
      ok: check?.ok !== undefined ? Boolean(check.ok) : check?.status === 'ok',
      detail: sanitize(parts.join(' ')),
    };
  });
  let authOk = typeof payload?.authOk === 'boolean' ? payload.authOk : undefined;
  if (authOk === undefined) {
    const auth = (Array.isArray(payload?.checks) ? payload.checks : [])
      .find((check) => check?.name === 'canvas_auth' || check?.name === 'auth');
    if (auth) authOk = auth.ok === true || auth.status === 'ok' || auth.detail?.auth === 'ok';
    else authOk = checks.length > 0 && checks.every((check) => check.ok);
  }
  const rawStatus = String(payload?.status ?? payload?.summary?.status ?? '').toUpperCase();
  const status = rawStatus.toUpperCase() === 'OK' ? 'OK' : 'DEGRADED';
  return { status, checks, authOk: Boolean(authOk) };
}

function unavailableDoctor(reason) {
  return {
    status: 'DEGRADED',
    authOk: false,
    checks: [{ name: 'uni doctor', ok: false, detail: sanitize(reason) }],
  };
}

async function handleDoctor(request, response, deps) {
  const run = await runCli(['doctor', '--json'], deps);
  if (!run.ok) return json(response, unavailableDoctor('uni doctor failed: ' + run.reason));
  const parsed = parseJson(run.stdout);
  if (!parsed) return json(response, unavailableDoctor('uni doctor returned no machine-readable result'));
  return json(response, normalizeDoctor(parsed));
}

/* ── static files (safe path resolution) ──────────────────────────── */

async function serveStatic(request, response, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch { return json(response, { error: 'not found' }, 404); }
  if (decoded.includes('\0') || decoded.includes('\\'))
    return json(response, { error: 'not found' }, 404);
  const relative = decoded === '/' ? 'index.html' : decoded.replace(/^\/+/, '');
  const target = resolve(HERE, relative);
  if (target !== HERE && !target.startsWith(HERE + sep))
    return json(response, { error: 'not found' }, 404);
  let info;
  try { info = await stat(target); }
  catch { return json(response, { error: 'not found' }, 404); }
  if (!info.isFile()) return json(response, { error: 'not found' }, 404);
  let body = await readFile(target);
  // Live mode only: inject the fetch-based bridge adapter so plain static
  // hosting keeps the deterministic mock. index.html itself stays unchanged.
  if (relative === 'index.html') {
    const html = body.toString('utf-8');
    body = Buffer.from(html.replace('</body>', '  <script src="bridge.js"></script>\n</body>'));
  }
  response.writeHead(200, {
    'content-type': MIME[extname(target).toLowerCase()] || 'application/octet-stream',
    'content-length': body.length,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  return response.end(request.method === 'HEAD' ? undefined : body);
}

/* ── service / router ─────────────────────────────────────────────── */

export function createUniBotService(deps = {}) {
  const state = deps.state || createStore();
  // The OpenCode runner is opt-in so existing deterministic tests never spawn a model.
  const runner = deps.runner || (process.env.UNIBOT_USE_OPENCODE === '1'
    ? createRunner({
        state,
        cwd: deps.universityRoot || UNIVERSITY_ROOT,
        opencodeBin: process.env.UNIBOT_OPENCODE_BIN || 'opencode',
        agent: process.env.UNIBOT_AGENT || undefined,
        model: process.env.UNIBOT_MODEL || undefined,
      })
    : null);
  deps.state = state;
  deps.runner = runner;
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://127.0.0.1');
      const path = url.pathname;
      if (path === '/api/health' && request.method === 'GET')
        return json(response, { status: 'ok' });
      if (path === '/api/ask' && request.method === 'POST')
        return await handleAsk(request, response, deps);
      if (path === '/api/brief' && request.method === 'POST')
        return await handleBrief(request, response, deps);
      if (path === '/api/doctor' && request.method === 'POST')
        return await handleDoctor(request, response, deps);
      if (path === '/api/fork' && request.method === 'POST') {
        if (!deps.runner) return json(response, { error: 'runner not enabled' }, 501);
        const body = parseJson(await requestBody(request));
        const botId = BOT_IDS.has(body?.botId) ? body.botId : 'conductor';
        const holder = typeof body?.holder === 'string' && body.holder.length <= 64
          ? sanitize(body.holder) : 'web';
        const result = await deps.runner.fork({ botId, holder });
        if (!result.ok)
          return json(response, { error: result.status }, result.status === 'running' ? 409 : 502);
        return json(response, result);
      }
      if (path === '/api/sessions' && request.method === 'GET')
        return json(response, deps.runner ? deps.runner.sessions() : {});
      if (path === '/api/changes' && request.method === 'GET') {
        const since = Number(url.searchParams.get('since') ?? 0) || 0;
        const limit = Number(url.searchParams.get('limit') ?? 200) || 200;
        return json(response, await deps.state.changes({ since, limit }));
      }
      if (path === '/api/verify' && request.method === 'GET')
        return json(response, await deps.state.verifyArtifacts(deps.universityRoot || UNIVERSITY_ROOT));
      if (path.startsWith('/api/'))
        return json(response, { error: 'not found' }, 404);
      if (request.method === 'GET' || request.method === 'HEAD')
        return await serveStatic(request, response, path);
      return json(response, { error: 'not found' }, 404);
    } catch (error) {
      if (!response.headersSent) return json(response, { error: 'internal error' }, 500);
      response.destroy(error);
    }
  });
  return {
    server,
    close: async () => {
      if (server.listening)
        await new Promise((ok, bad) => server.close((error) => error ? bad(error) : ok()));
    },
  };
}

export async function startService(options = {}) {
  const { port = Number(process.env.PORT ?? DEFAULT_PORT), host = LOOPBACK_HOST, ...deps } = options;
  const service = createUniBotService(deps);
  await new Promise((ok, bad) => {
    service.server.once('error', bad);
    service.server.listen(port, host, () => {
      service.server.off('error', bad);
      ok();
    });
  });
  return service;
}

async function main() {
  const port = Number(process.env.PORT ?? DEFAULT_PORT);
  const service = await startService({ port });
  service.server.on('error', (error) => {
    process.stderr.write(`[uni-bot] ${error.message}\n`);
    process.exitCode = 1;
  });
  process.stdout.write(`[uni-bot] http://${LOOPBACK_HOST}:${port}\n`);
  const stop = async () => { await service.close(); process.exit(0); };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
  main().catch((error) => {
    process.stderr.write(`[uni-bot] ${error.message}\n`);
    process.exitCode = 1;
  });
