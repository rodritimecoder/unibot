import { createHash, randomBytes } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

const MAX_CONTENT_BYTES = 512 * 1024;
const LOG_WINDOW = 2000;
const LOCK_TIMEOUT_MS = 5000;
const LOCK_STALE_MS = 10_000;
const LOCK_RETRY_MS = 3;

function expandHome(value) {
  const text = String(value ?? '');
  if (text === '~') return homedir();
  if (text.startsWith('~/')) return join(homedir(), text.slice(2));
  return text;
}

function defaultRoot() {
  return process.env.UNIBOT_STATE_DIR
    ? expandHome(process.env.UNIBOT_STATE_DIR)
    : join(homedir(), '.local', 'state', 'uni-bot');
}

function delay(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

function etagOf(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

function sizeOf(content) {
  return Buffer.isBuffer(content) ? content.length : Buffer.byteLength(String(content));
}

function unsafePath(path) {
  if (typeof path !== 'string' || path.length === 0) return true;
  if (path.includes('\0') || path.includes('\\')) return true;
  if (isAbsolute(path)) return true;
  return path.split('/').some((part) => part === '..');
}

function within(rootAbs, path) {
  const target = resolve(rootAbs, path);
  return target === rootAbs || target.startsWith(rootAbs + sep) ? target : null;
}

export function createStore({ root } = {}) {
  const stateRoot = expandHome(root ?? defaultRoot());
  const files = {
    leases: join(stateRoot, 'leases.json'),
    turns: join(stateRoot, 'turns.json'),
    artifacts: join(stateRoot, 'artifacts.json'),
    changes: join(stateRoot, 'changes.jsonl'),
  };
  const lockDir = join(stateRoot, '.lock');

  async function ensureRoot() {
    await fs.mkdir(stateRoot, { recursive: true });
  }

  async function readJson(file, fallback) {
    try {
      return JSON.parse(await fs.readFile(file, 'utf8'));
    } catch {
      return fallback;
    }
  }

  async function readJsonl(file) {
    let text;
    try {
      text = await fs.readFile(file, 'utf8');
    } catch {
      return [];
    }
    const rows = [];
    for (const line of text.split(/\r?\n/)) {
      if (!line) continue;
      try {
        rows.push(JSON.parse(line));
      } catch {
        // A torn tail is ignored; atomic renames make this rare.
      }
    }
    return rows;
  }

  async function atomicWrite(file, data) {
    await ensureRoot();
    const dir = dirname(file);
    await fs.mkdir(dir, { recursive: true });
    const tmp = join(dir, `.tmp-${process.pid}-${randomBytes(8).toString('hex')}`);
    try {
      await fs.writeFile(tmp, data);
      await fs.rename(tmp, file);
    } catch (error) {
      try { await fs.rm(tmp, { force: true }); } catch { /* already gone */ }
      throw error;
    }
  }

  const writeJson = (file, value) => atomicWrite(file, JSON.stringify(value));

  async function appendChangeLocked(entry) {
    const rows = await readJsonl(files.changes);
    const seq = rows.length ? rows[rows.length - 1].seq + 1 : 1;
    const record = { ...entry, seq };
    rows.push(record);
    const windowed = rows.length > LOG_WINDOW ? rows.slice(-LOG_WINDOW) : rows;
    await atomicWrite(files.changes, windowed.map((row) => JSON.stringify(row)).join('\n') + '\n');
    return record;
  }

  async function acquireLock() {
    await ensureRoot();
    const deadline = Date.now() + LOCK_TIMEOUT_MS;
    while (true) {
      try {
        await fs.mkdir(lockDir);
        return;
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        let stale = false;
        try {
          stale = Date.now() - (await fs.stat(lockDir)).mtimeMs > LOCK_STALE_MS;
        } catch { /* lock vanished between stat calls */ }
        if (stale) {
          try { await fs.rm(lockDir, { recursive: true, force: true }); } catch { /* noop */ }
          continue;
        }
        if (Date.now() >= deadline)
          throw Object.assign(new Error('state lock timeout'), { code: 'LOCK_TIMEOUT' });
        await delay(LOCK_RETRY_MS + Math.random() * LOCK_RETRY_MS);
      }
    }
  }

  async function releaseLock() {
    try { await fs.rm(lockDir, { recursive: true, force: true }); } catch { /* noop */ }
  }

  async function withLock(fn) {
    await acquireLock();
    try {
      return await fn();
    } finally {
      await releaseLock();
    }
  }

  function acquireLease(path, holder, ttlMs = 60000) {
    return withLock(async () => {
      const leases = await readJson(files.leases, {});
      const artifacts = await readJson(files.artifacts, {});
      const now = Date.now();
      const current = leases[path];
      if (current && current.expiresAt > now && current.holder !== holder)
        return { ok: false, status: 'held', holder: current.holder, expiresAt: current.expiresAt };
      leases[path] = { holder, expiresAt: now + Math.max(0, Number(ttlMs) || 0) };
      await writeJson(files.leases, leases);
      return { ok: true, etag: artifacts[path]?.etag ?? null };
    });
  }

  function releaseLease(path, holder) {
    return withLock(async () => {
      const leases = await readJson(files.leases, {});
      const current = leases[path];
      if (!current || current.holder !== holder) return false;
      delete leases[path];
      await writeJson(files.leases, leases);
      return true;
    });
  }

  function acquireTurn(botId, holder, ttlMs = 120000) {
    return withLock(async () => {
      const turns = await readJson(files.turns, {});
      const now = Date.now();
      const current = turns[botId];
      if (current && current.expiresAt > now)
        return { ok: false, status: 'running', holder: current.holder, expiresAt: current.expiresAt };
      const leaseId = randomBytes(16).toString('hex');
      const expiresAt = now + Math.max(0, Number(ttlMs) || 0);
      turns[botId] = { holder, leaseId, expiresAt };
      await writeJson(files.turns, turns);
      return { ok: true, leaseId, expiresAt };
    });
  }

  function releaseTurn(botId, leaseId) {
    return withLock(async () => {
      const turns = await readJson(files.turns, {});
      const current = turns[botId];
      if (!current || current.leaseId !== leaseId) return false;
      delete turns[botId];
      await writeJson(files.turns, turns);
      return true;
    });
  }

  function writeArtifact({ path, holder, expectedEtag, content, absoluteRoot } = {}) {
    if (unsafePath(path)) return Promise.resolve({ ok: false, status: 'unsafe-path' });
    const bytes = sizeOf(content);
    if (bytes > MAX_CONTENT_BYTES) return Promise.resolve({ ok: false, status: 'too-large' });
    const target = within(resolve(String(absoluteRoot ?? stateRoot)), path);
    if (!target) return Promise.resolve({ ok: false, status: 'unsafe-path' });

    return withLock(async () => {
      const leases = await readJson(files.leases, {});
      const artifacts = await readJson(files.artifacts, {});
      const now = Date.now();
      const lease = leases[path];
      if (!lease || lease.expiresAt <= now) return { ok: false, status: 'no-lease' };
      if (lease.holder !== holder) return { ok: false, status: 'held-by-other' };

      const currentEtag = artifacts[path]?.etag ?? null;
      if ((expectedEtag ?? null) !== currentEtag)
        return { ok: false, status: 'stale', currentEtag };

      const etag = etagOf(content);
      const version = (artifacts[path]?.version ?? 0) + 1;
      const dir = dirname(target);
      await fs.mkdir(dir, { recursive: true });
      const tmp = join(dir, `.tmp-${process.pid}-${randomBytes(8).toString('hex')}`);
      try {
        await fs.writeFile(tmp, content);
        await fs.rename(tmp, target);
      } catch (error) {
        try { await fs.rm(tmp, { force: true }); } catch { /* already gone */ }
        throw error;
      }

      artifacts[path] = {
        path, etag, size: bytes, version, holder, at: new Date().toISOString(),
      };
      await writeJson(files.artifacts, artifacts);
      const change = await appendChangeLocked({
        op: 'write', path, etag, size: bytes, version,
        at: new Date().toISOString(), holder,
      });
      return { ok: true, etag, version, seq: change.seq };
    });
  }

  function appendChange(entry) {
    return withLock(() => appendChangeLocked(entry));
  }

  function changes({ since = 0, limit = 200 } = {}) {
    return (async () => {
      const rows = await readJsonl(files.changes);
      const lastSeq = rows.length ? rows[rows.length - 1].seq : 0;
      const oldestSeq = rows.length ? rows[0].seq : 0;
      const cursor = Number(since);
      const resync = rows.length > 0 && cursor < oldestSeq - 1;
      const entries = rows
        .filter((row) => row.seq > cursor)
        .slice(0, Math.max(0, Number(limit)));
      const nextCursor = entries.length ? entries[entries.length - 1].seq : lastSeq;
      return { entries, nextCursor, resync };
    })();
  }

  function verifyArtifacts(absoluteRoot) {
    return (async () => {
      const artifacts = await readJson(files.artifacts, {});
      const rootAbs = resolve(String(absoluteRoot ?? stateRoot));
      const drift = [];
      for (const [path, record] of Object.entries(artifacts)) {
        const target = within(rootAbs, path);
        let actual;
        try {
          actual = target ? etagOf(await fs.readFile(target)) : null;
        } catch {
          actual = null;
        }
        if (actual !== record.etag) drift.push({ path, expected: record.etag, actual });
      }
      return { ok: drift.length === 0, drift };
    })();
  }

  return Object.freeze({
    acquireLease,
    releaseLease,
    acquireTurn,
    releaseTurn,
    writeArtifact,
    appendChange,
    changes,
    verifyArtifacts,
  });
}
