/* uni-bot — local change-log committer.
   Replays artifact writes recorded by state.mjs into git via guarded-commit.
   No cloud, no polling loop: run explicitly (or from a timer) with `run`.
   `verify` compares recorded etags with the working tree; git remains the record. */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';

import { createStore } from './state.mjs';

const REPO = process.env.UNIBOT_REPO || '/home/rodri/University';
const STATE_ROOT = process.env.UNIBOT_STATE_DIR
  ? (process.env.UNIBOT_STATE_DIR.startsWith('~/')
      ? join(homedir(), process.env.UNIBOT_STATE_DIR.slice(2))
      : process.env.UNIBOT_STATE_DIR)
  : join(homedir(), '.local', 'state', 'uni-bot');
const CURSOR_FILE = join(STATE_ROOT, 'committer-cursor.json');

const ALLOWED = (path) =>
  typeof path === 'string' && !isAbsolute(path) && !path.includes('..') &&
  !path.includes('\\') && !path.includes('\0') &&
  (/^inbox\//.test(path) || /\/(outputs|markdown)\//.test(path));

const etagOf = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 16);

async function readCursor() {
  try {
    const value = JSON.parse(await readFile(CURSOR_FILE, 'utf8'));
    return Number(value.cursor) || 0;
  } catch {
    return 0;
  }
}

async function writeCursor(cursor) {
  await mkdir(dirname(CURSOR_FILE), { recursive: true });
  await writeFile(CURSOR_FILE, JSON.stringify({ cursor, at: new Date().toISOString() }));
}

function runGuardedCommit(paths) {
  const args = [
    'guarded-commit', '--repo', REPO,
    ...paths.flatMap((path) => ['--include', path]),
    '-m', `chore(uni-bot): replay ${paths.length} artifact write(s)`,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn('git-sync', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { err += chunk; });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, out: out.trim(), err: err.trim() }));
  });
}

async function run() {
  const store = createStore();
  const cursor = await readCursor();
  const { entries, nextCursor, resync } = await store.changes({ since: cursor, limit: 200 });
  if (resync) {
    await writeCursor(nextCursor);
    return { status: 'resync', note: 'change-log window moved; cursor reset without replay', cursor: nextCursor };
  }
  if (!entries.length) return { status: 'idle', cursor };

  const paths = [];
  let lastSeq = cursor;
  for (const entry of entries) {
    lastSeq = Math.max(lastSeq, Number(entry.seq) || 0);
    if (entry.op !== 'write' || !ALLOWED(entry.path)) continue;
    try {
      const bytes = await readFile(join(REPO, entry.path));
      if (etagOf(bytes) !== entry.etag) continue; // drift: do not commit a tampered artifact
    } catch {
      continue; // missing file: skip, drift check will report it
    }
    if (!paths.includes(entry.path)) paths.push(entry.path);
  }
  if (!paths.length) {
    await writeCursor(lastSeq);
    return { status: 'skipped', reason: 'no committed artifact paths matched', cursor: lastSeq };
  }

  const result = await runGuardedCommit(paths);
  if (result.code !== 0) return { status: 'error', code: result.code, err: result.err };
  await writeCursor(lastSeq);
  return { status: 'committed', paths, cursor: lastSeq, out: result.out };
}

async function verify() {
  const store = createStore();
  const report = await store.verifyArtifacts(REPO);
  return { ...report, repo: REPO };
}

const command = process.argv[2] || 'run';
const result = command === 'verify' ? await verify() : await run();
console.log(JSON.stringify(result, null, 2));
if (command === 'verify' && !result.ok) process.exitCode = 1;
if (result.status === 'error') process.exitCode = 1;
