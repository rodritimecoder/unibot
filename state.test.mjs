import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createStore } from './state.mjs';

const ETAG = /^[0-9a-f]{16}$/;

function delay(ms) {
  return new Promise((done) => setTimeout(done, ms));
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'unibot-state-test-'));
  const stateDir = join(dir, 'state');
  const artifactRoot = join(dir, 'artifacts');
  await mkdir(stateDir, { recursive: true });
  await mkdir(artifactRoot, { recursive: true });
  process.env.UNIBOT_STATE_DIR = stateDir;
  const store = createStore();
  return {
    store,
    stateDir,
    artifactRoot,
    cleanup: async () => {
      delete process.env.UNIBOT_STATE_DIR;
      await rm(dir, { recursive: true, force: true });
    },
  };
}

function hash(content) {
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

test('createStore exposes a frozen, exact API', async () => {
  const s = await setup();
  try {
    assert.equal(Object.isFrozen(s.store), true);
    assert.deepEqual(Object.keys(s.store).sort(), [
      'acquireLease', 'acquireTurn', 'appendChange', 'changes',
      'releaseLease', 'releaseTurn', 'verifyArtifacts', 'writeArtifact',
    ]);
  } finally {
    await s.cleanup();
  }
});

test('10 parallel acquireLease attempts yield exactly one holder', async () => {
  const s = await setup();
  try {
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => s.store.acquireLease('shared.txt', `h${i}`))
    );
    assert.equal(results.filter((r) => r.ok).length, 1);
    const refused = results.filter((r) => !r.ok);
    assert.equal(refused.length, 9);
    for (const r of refused) {
      assert.equal(r.status, 'held');
      assert.match(r.holder, /^h\d$/);
      assert.ok(r.expiresAt > Date.now());
    }
    const winner = [];
    for (let i = 0; i < 10; i += 1)
      if (await s.store.releaseLease('shared.txt', `h${i}`)) winner.push(`h${i}`);
    assert.equal(winner.length, 1);
    assert.match(winner[0], /^h\d$/);
    assert.equal(await s.store.releaseLease('shared.txt', 'nobody'), false);
  } finally {
    await s.cleanup();
  }
});

test('write requires a live lease AND a fresh etag; stale returns currentEtag', async () => {
  const s = await setup();
  try {
    const noLease = await s.store.writeArtifact({
      path: 'note.txt', holder: 'alice', expectedEtag: null,
      content: 'v0', absoluteRoot: s.artifactRoot,
    });
    assert.deepEqual(noLease, { ok: false, status: 'no-lease' });
    assert.equal(await exists(join(s.artifactRoot, 'note.txt')), false);

    const acq = await s.store.acquireLease('note.txt', 'alice');
    assert.deepEqual(acq, { ok: true, etag: null });
    const first = await s.store.writeArtifact({
      path: 'note.txt', holder: 'alice', expectedEtag: acq.etag,
      content: 'v1', absoluteRoot: s.artifactRoot,
    });
    assert.equal(first.ok, true);
    assert.equal(first.version, 1);
    assert.equal(first.etag, hash('v1'));
    assert.match(first.etag, ETAG);

    const stale = await s.store.writeArtifact({
      path: 'note.txt', holder: 'alice', expectedEtag: null,
      content: 'hijack', absoluteRoot: s.artifactRoot,
    });
    assert.equal(stale.ok, false);
    assert.equal(stale.status, 'stale');
    assert.equal(stale.currentEtag, first.etag);
    assert.equal(await readFile(join(s.artifactRoot, 'note.txt'), 'utf8'), 'v1');

    const second = await s.store.writeArtifact({
      path: 'note.txt', holder: 'alice', expectedEtag: first.etag,
      content: 'v2', absoluteRoot: s.artifactRoot,
    });
    assert.equal(second.ok, true);
    assert.equal(second.version, 2);
    assert.equal(second.etag, hash('v2'));
    assert.equal(await readFile(join(s.artifactRoot, 'note.txt'), 'utf8'), 'v2');

    assert.equal(await s.store.releaseLease('note.txt', 'alice'), true);
    const reacquired = await s.store.acquireLease('note.txt', 'bob');
    assert.equal(reacquired.ok, true);
    assert.equal(reacquired.etag, second.etag);
  } finally {
    await s.cleanup();
  }
});

test('an expired lease is reclaimed and a stale holder is refused', async () => {
  const s = await setup();
  try {
    const old = await s.store.acquireLease('expire.txt', 'old', 20);
    assert.equal(old.ok, true);
    await delay(45);
    const takeover = await s.store.acquireLease('expire.txt', 'new', 60000);
    assert.equal(takeover.ok, true);

    const wrote = await s.store.writeArtifact({
      path: 'expire.txt', holder: 'old', expectedEtag: null,
      content: 'too late', absoluteRoot: s.artifactRoot,
    });
    assert.equal(wrote.ok, false);
    assert.equal(wrote.status, 'held-by-other');
    assert.equal(await exists(join(s.artifactRoot, 'expire.txt')), false);

    const valid = await s.store.writeArtifact({
      path: 'expire.txt', holder: 'new', expectedEtag: null,
      content: 'ok', absoluteRoot: s.artifactRoot,
    });
    assert.equal(valid.ok, true);
  } finally {
    await s.cleanup();
  }
});

test('turn leases refuse a running turn, release by leaseId, and reclaim on TTL', async () => {
  const s = await setup();
  try {
    const first = await s.store.acquireTurn('copy', 'runner-a', 1000);
    assert.equal(first.ok, true);
    assert.match(first.leaseId, /^[0-9a-f]{32}$/);
    assert.ok(first.expiresAt > Date.now());

    const running = await s.store.acquireTurn('copy', 'runner-b', 1000);
    assert.equal(running.ok, false);
    assert.equal(running.status, 'running');
    assert.equal(running.holder, 'runner-a');
    assert.equal(running.expiresAt, first.expiresAt);

    const otherBot = await s.store.acquireTurn('conductor', 'runner-b', 1000);
    assert.equal(otherBot.ok, true);

    assert.equal(await s.store.releaseTurn('copy', 'wrong-id'), false);
    assert.equal(await s.store.releaseTurn('copy', first.leaseId), true);
    assert.equal(await s.store.releaseTurn('copy', first.leaseId), false);
    assert.equal((await s.store.acquireTurn('copy', 'runner-c', 1000)).ok, true);

    const short = await s.store.acquireTurn('tests', 'runner-d', 20);
    assert.equal(short.ok, true);
    await delay(45);
    const reclaimed = await s.store.acquireTurn('tests', 'runner-e', 60000);
    assert.equal(reclaimed.ok, true);
    assert.notEqual(reclaimed.leaseId, short.leaseId);
  } finally {
    await s.cleanup();
  }
});

test('oversized and unsafe paths are refused with no file and no log entry', async () => {
  const s = await setup();
  try {
    const before = await s.store.changes();
    assert.deepEqual(before.entries, []);

    await s.store.acquireLease('big.txt', 'h');
    const big = await s.store.writeArtifact({
      path: 'big.txt', holder: 'h', expectedEtag: null,
      content: 'x'.repeat(512 * 1024 + 1), absoluteRoot: s.artifactRoot,
    });
    assert.equal(big.ok, false);
    assert.equal(big.status, 'too-large');

    for (const path of ['/absolute.txt', '../escape.txt', 'a/../b.txt', 'a\\b.txt', 'bad\0name', '']) {
      const result = await s.store.writeArtifact({
        path, holder: 'h', expectedEtag: null, content: 'x', absoluteRoot: s.artifactRoot,
      });
      assert.equal(result.ok, false, `expected refusal for ${JSON.stringify(path)}`);
      assert.equal(result.status, 'unsafe-path');
    }

    const after = await s.store.changes();
    assert.deepEqual(after.entries, before.entries);
    assert.deepEqual(await readdir(s.artifactRoot), []);
  } finally {
    await s.cleanup();
  }
});

test('atomic write places byte-exact content under nested paths', async () => {
  const s = await setup();
  try {
    const content = 'line one\nline two — ünïcode ✓\n';
    const path = 'nested/deep/file.txt';
    await s.store.acquireLease(path, 'h');
    const written = await s.store.writeArtifact({
      path, holder: 'h', expectedEtag: null, content, absoluteRoot: s.artifactRoot,
    });
    assert.equal(written.ok, true);
    assert.equal(written.etag, hash(content));
    assert.match(written.etag, ETAG);
    assert.equal((await s.store.changes({ since: 0 })).entries[0].size, Buffer.byteLength(content));
    assert.equal(await readFile(join(s.artifactRoot, path), 'utf8'), content);
    assert.deepEqual(await readdir(join(s.artifactRoot, 'nested', 'deep')), ['file.txt']);
  } finally {
    await s.cleanup();
  }
});

test('change log has a cursor, honours limit, and returns resync below the compaction window', async () => {
  const s = await setup();
  try {
    const initial = await s.store.changes();
    assert.deepEqual(initial.entries, []);
    assert.equal(initial.resync, false);
    assert.equal(initial.nextCursor, 0);

    for (const path of ['one.txt', 'two.txt', 'three.txt']) {
      await s.store.acquireLease(path, 'h');
      await s.store.writeArtifact({
        path, holder: 'h', expectedEtag: null, content: path, absoluteRoot: s.artifactRoot,
      });
    }
    const all = await s.store.changes({ since: 0 });
    assert.equal(all.entries.length, 3);
    assert.deepEqual(all.entries.map((entry) => entry.op), ['write', 'write', 'write']);
    assert.deepEqual(all.entries.map((entry) => entry.path), ['one.txt', 'two.txt', 'three.txt']);
    assert.equal(all.nextCursor, all.entries[2].seq);
    for (const entry of all.entries) {
      assert.deepEqual(Object.keys(entry).sort(), [
        'at', 'etag', 'holder', 'op', 'path', 'seq', 'size', 'version',
      ]);
    }

    const paged = await s.store.changes({ since: all.entries[0].seq, limit: 1 });
    assert.equal(paged.entries.length, 1);
    assert.equal(paged.entries[0].seq, all.entries[1].seq);
    assert.equal(paged.nextCursor, all.entries[1].seq);
    assert.equal(paged.resync, false);

    const appended = await s.store.appendChange({ op: 'delete', path: 'gone.txt', etag: null, size: 0, holder: 'h' });
    assert.equal(appended.seq, all.entries[2].seq + 1);
    assert.equal(appended.op, 'delete');

    const synthetic = [];
    for (let seq = 1; seq <= appended.seq + 1999; seq += 1)
      synthetic.push(JSON.stringify({
        seq, op: 'write', path: 'bulk.txt', etag: 'e' + seq, size: 1, version: seq,
        at: '2026-01-01T00:00:00.000Z', holder: 'bulk',
      }));
    await writeFile(join(s.stateDir, 'changes.jsonl'), synthetic.join('\n') + '\n');
    const compacting = await s.store.appendChange({ op: 'write', path: 'bulk.txt', etag: 'final', size: 1, version: 1, holder: 'bulk' });
    assert.equal(compacting.seq, appended.seq + 2000);

    const resynced = await s.store.changes({ since: 0 });
    assert.equal(resynced.resync, true);
    assert.ok(resynced.entries.length <= 200);
    const recent = await s.store.changes({ since: compacting.seq - 5 });
    assert.equal(recent.resync, false);
    assert.equal(recent.entries.length, 5);
    assert.equal(recent.entries[4].seq, compacting.seq);
  } finally {
    await s.cleanup();
  }
});

test('verifyArtifacts detects tampering and removal without modifying anything', async () => {
  const s = await setup();
  try {
    await s.store.acquireLease('a.txt', 'h');
    await s.store.acquireLease('b.txt', 'h');
    const a = await s.store.writeArtifact({
      path: 'a.txt', holder: 'h', expectedEtag: null, content: 'alpha', absoluteRoot: s.artifactRoot,
    });
    await s.store.writeArtifact({
      path: 'b.txt', holder: 'h', expectedEtag: null, content: 'beta', absoluteRoot: s.artifactRoot,
    });

    let verification = await s.store.verifyArtifacts(s.artifactRoot);
    assert.deepEqual(verification, { ok: true, drift: [] });

    await writeFile(join(s.artifactRoot, 'a.txt'), 'tampered');
    verification = await s.store.verifyArtifacts(s.artifactRoot);
    assert.equal(verification.ok, false);
    assert.equal(verification.drift.length, 1);
    assert.equal(verification.drift[0].path, 'a.txt');
    assert.equal(verification.drift[0].expected, a.etag);
    assert.match(verification.drift[0].actual, ETAG);
    assert.notEqual(verification.drift[0].actual, a.etag);
    assert.equal(await readFile(join(s.artifactRoot, 'a.txt'), 'utf8'), 'tampered');
    assert.equal(await readFile(join(s.artifactRoot, 'b.txt'), 'utf8'), 'beta');

    await writeFile(join(s.artifactRoot, 'a.txt'), 'alpha');
    assert.equal((await s.store.verifyArtifacts(s.artifactRoot)).ok, true);

    await rm(join(s.artifactRoot, 'b.txt'));
    verification = await s.store.verifyArtifacts(s.artifactRoot);
    assert.equal(verification.ok, false);
    assert.equal(verification.drift.length, 1);
    assert.equal(verification.drift[0].path, 'b.txt');
    assert.equal(verification.drift[0].actual, null);
  } finally {
    await s.cleanup();
  }
});
