import test, { after } from "node:test";
import assert from "node:assert/strict";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRunner } from "./runner.mjs";

const tmp = mkdtempSync(join(tmpdir(), "unibot-runner-test-"));
const argvLog = join(tmp, "argv.log");
const fakeBin = join(tmp, "fake-opencode.mjs");

/* Fake opencode: writes each argv array to a log, then emits JSON lines with
   a sessionID and a few text deltas. Behaviour is driven by env vars so no
   real opencode or model is ever invoked. */
const FAKE = `#!/usr/bin/env node
import { appendFileSync } from "node:fs";
const argv = process.argv.slice(2);
const log = process.env.UNIBOT_FAKE_ARGV_LOG;
if (log) appendFileSync(log, JSON.stringify(argv) + "\\n");
const mode = process.env.UNIBOT_FAKE_MODE || "ok";
const slow = Number(process.env.UNIBOT_FAKE_SLOW_MS || 0);
const sid = process.env.UNIBOT_FAKE_SESSION || "ses_test123";
function line(obj) { process.stdout.write(JSON.stringify(obj) + "\\n"); }
function emitAll() {
  line({ type: "session", sessionID: sid });
  const deltas = (process.env.UNIBOT_FAKE_DELTAS ?? "Hello| world|!").split("|");
  for (const d of deltas) line({ type: "text", delta: d, sessionID: sid });
  if (process.env.UNIBOT_FAKE_CITE === "1")
    line({ type: "text", delta: " See [notes.md:42] and [12:34].", sessionID: sid });
}
if (mode === "timeout") {
  setInterval(() => {}, 1_000_000);
} else if (mode === "stream") {
  line({ type: "session", sessionID: sid });
  line({ type: "text", delta: "Hello", sessionID: sid });
  setTimeout(() => {
    line({ type: "text", delta: " world", sessionID: sid });
    line({ type: "text", delta: "!", sessionID: sid });
  }, 60);
} else if (slow > 0) {
  setTimeout(emitAll, slow);
} else {
  emitAll();
}
`;

writeFileSync(fakeBin, FAKE);
chmodSync(fakeBin, 0o755);
writeFileSync(argvLog, "");
process.env.UNIBOT_OPENCODE_BIN = fakeBin;
process.env.UNIBOT_FAKE_ARGV_LOG = argvLog;

after(() => {
  rmSync(tmp, { recursive: true, force: true });
  for (const key of [
    "UNIBOT_OPENCODE_BIN",
    "UNIBOT_FAKE_ARGV_LOG",
    "UNIBOT_FAKE_MODE",
    "UNIBOT_FAKE_SLOW_MS",
    "UNIBOT_FAKE_CITE",
    "UNIBOT_FAKE_SESSION",
    "UNIBOT_FAKE_DELTAS",
  ]) {
    delete process.env[key];
  }
});

function makeState() {
  const events = [];
  const active = new Map();
  let seq = 0;
  return {
    events,
    active,
    async acquireTurn(botId, holder) {
      events.push({ op: "acquire", botId, holder });
      if (active.has(botId)) return { ok: false };
      const leaseId = `lease_${++seq}`;
      active.set(botId, leaseId);
      return { ok: true, leaseId };
    },
    async releaseTurn(botId, leaseId) {
      events.push({ op: "release", botId, leaseId });
      if (active.get(botId) === leaseId) active.delete(botId);
      return { ok: true };
    },
  };
}

function resetArgv() {
  writeFileSync(argvLog, "");
}
function readArgv() {
  return readFileSync(argvLog, "utf8")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}
const newSessionDir = (name) => {
  const dir = join(tmp, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};

test("runner exposes only ask/fork/sessions (no brief/doctor model calls)", () => {
  const runner = createRunner({
    state: makeState(),
    cwd: tmp,
    sessionsDir: newSessionDir("surface"),
  });
  assert.deepEqual(Object.keys(runner).sort(), ["ask", "fork", "sessions"]);
});

test("turn lease acquired then released; answer and session returned", async () => {
  const state = makeState();
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("lease"),
    timeoutMs: 3000,
  });
  const deltas = [];
  const res = await runner.ask({
    botId: "copy",
    question: "what is due",
    holder: "ui",
    onDelta: (chunk) => deltas.push(chunk),
  });
  assert.equal(res.ok, true);
  assert.equal(res.grounded, false);
  assert.equal(res.answer, "no local evidence found — check Canvas?");
  assert.deepEqual(deltas, ["Hello", " world", "!"]);
  assert.equal(res.sessionID, "ses_test123");
  assert.deepEqual(
    state.events.map((event) => event.op),
    ["acquire", "release"],
  );
  assert.equal(state.events[0].botId, "copy");
  assert.equal(state.events[0].holder, "ui");
  assert.equal(state.events[1].leaseId, "lease_1");
});

test("second concurrent ask is refused with status running", async () => {
  const state = makeState();
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("concurrent"),
    timeoutMs: 3000,
  });
  process.env.UNIBOT_FAKE_SLOW_MS = "250";
  const first = runner.ask({ botId: "conductor", question: "first", holder: "ui" });
  await new Promise((resolve) => setTimeout(resolve, 25));
  const second = await runner.ask({ botId: "conductor", question: "second", holder: "ui" });
  assert.deepEqual(second, { ok: false, status: "running" });
  const firstRes = await first;
  assert.equal(firstRes.ok, true);
  assert.equal(state.active.size, 0);
  assert.equal(state.events.filter((event) => event.op === "acquire").length, 2);
  assert.equal(state.events.filter((event) => event.op === "release").length, 1);
  delete process.env.UNIBOT_FAKE_SLOW_MS;
});

test("session id reused on next ask", async () => {
  const state = makeState();
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("reuse"),
    timeoutMs: 3000,
  });
  resetArgv();
  await runner.ask({ botId: "frontend", question: "one", holder: "ui" });
  assert.equal(readArgv().at(-1).includes("--session"), false);
  resetArgv();
  await runner.ask({ botId: "frontend", question: "two", holder: "ui" });
  const argv = readArgv().at(-1);
  const index = argv.indexOf("--session");
  assert.ok(index >= 0);
  assert.equal(argv[index + 1], "ses_test123");
  assert.deepEqual(runner.sessions(), { frontend: "ses_test123" });
});

test("fork adds --session parent plus --fork", async () => {
  const state = makeState();
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("fork"),
    timeoutMs: 3000,
  });
  resetArgv();
  await runner.ask({ botId: "tests", question: "seed", holder: "ui" });
  resetArgv();
  const forked = await runner.fork({ botId: "tests", holder: "ui" });
  assert.equal(forked.ok, true);
  assert.equal(forked.sessionID, "ses_test123");
  const argv = readArgv().at(-1);
  assert.deepEqual(argv.slice(0, 4), ["run", "--format", "json", "--session"]);
  assert.equal(argv[4], "ses_test123");
  assert.ok(argv.includes("--fork"));
});

test("deltas streamed in order before completion", async () => {
  const state = makeState();
  process.env.UNIBOT_FAKE_MODE = "stream";
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("stream"),
    timeoutMs: 3000,
  });
  const seen = [];
  let done = false;
  let sawBeforeDone = false;
  const res = await runner.ask({
    botId: "copy",
    question: "stream",
    holder: "ui",
    onDelta: (chunk) => {
      seen.push(chunk);
      if (!done) sawBeforeDone = true;
    },
  });
  done = true;
  assert.equal(res.ok, true);
  assert.deepEqual(seen, ["Hello", " world", "!"]);
  assert.equal(sawBeforeDone, true);
  delete process.env.UNIBOT_FAKE_MODE;
});

test("citations extracted -> grounded; no citations -> explicit fallback", async () => {
  const state = makeState();
  process.env.UNIBOT_FAKE_CITE = "1";
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("cited"),
    timeoutMs: 3000,
  });
  const res = await runner.ask({ botId: "copy", question: "cite", holder: "ui" });
  assert.equal(res.grounded, true);
  assert.equal(res.citations.length, 2);
  assert.ok(res.citations.some((c) => c.path === "notes.md" && c.locator === "42"));
  assert.ok(res.citations.some((c) => c.path === "" && c.locator === "12:34"));
  assert.match(res.answer, /notes\.md:42/);
  delete process.env.UNIBOT_FAKE_CITE;

  const state2 = makeState();
  const runner2 = createRunner({
    state: state2,
    cwd: tmp,
    sessionsDir: newSessionDir("uncited"),
    timeoutMs: 3000,
  });
  const res2 = await runner2.ask({ botId: "copy", question: "none", holder: "ui" });
  assert.equal(res2.grounded, false);
  assert.deepEqual(res2.citations, []);
  assert.equal(res2.answer, "no local evidence found — check Canvas?");
});

test("malicious question passed as argv value, never through a shell", async () => {
  const state = makeState();
  const sentinel = join(tmp, "pwned");
  const question = `"; touch ${sentinel}; echo $(id) \`whoami\` #`;
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("malicious"),
    timeoutMs: 3000,
  });
  resetArgv();
  const res = await runner.ask({ botId: "copy", question, holder: "ui" });
  assert.equal(res.ok, true);
  assert.equal(existsSync(sentinel), false);
  assert.equal(readArgv().at(-1).at(-1), question);
});

test("timeout kills child with SIGTERM and releases the lease", async () => {
  const state = makeState();
  process.env.UNIBOT_FAKE_MODE = "timeout";
  const runner = createRunner({
    state,
    cwd: tmp,
    sessionsDir: newSessionDir("timeout"),
    timeoutMs: 250,
  });
  const res = await runner.ask({ botId: "copy", question: "hang", holder: "ui" });
  assert.deepEqual(res, { ok: false, status: "error" });
  assert.equal(state.active.size, 0);
  assert.equal(state.events.filter((event) => event.op === "release").length, 1);
  delete process.env.UNIBOT_FAKE_MODE;
});
