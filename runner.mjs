/* uni-bot — local conversational runner.

   Dependency-free ESM. Spawns `opencode run --format json` with an argument
   array (never a shell). One persistent session per bot. This module only
   implements ask/fork — no model is ever invoked for brief or doctor. */

import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const NO_EVIDENCE = "no local evidence found — check Canvas?";
const DEFAULT_CWD = "/home/rodri/University";
const DEFAULT_TIMEOUT_MS = 120_000;

/* Strict validation for option values: no leading dash, no whitespace, no NUL. */
function safeCliArg(value, label) {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.startsWith("-") ||
    /[\s\0]/.test(value)
  ) {
    throw new Error(`unsafe ${label}`);
  }
  return value;
}

/* botId doubles as a filename — reject path separators and traversal. */
function safeBotId(value) {
  const id = safeCliArg(value, "botId");
  if (id.includes("/") || id.includes("\\") || id.includes("..") || id === ".") {
    throw new Error("unsafe botId");
  }
  return id;
}

/* A question is a natural-language argv value: whitespace is allowed, but
   NUL is not. A leading dash is guarded with `--` at the call site. */
function safePrompt(value) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0")) {
    throw new Error("question must be a non-empty string");
  }
  return value;
}

function extractCitations(text) {
  const citations = [];
  const seen = new Set();
  const add = (path, locator) => {
    const key = `${path}\0${locator}`;
    if (seen.has(key)) return;
    seen.add(key);
    citations.push({ path, locator });
  };
  if (typeof text !== "string") return citations;

  const tsRe = /\[(\d{1,2}:\d{2}(?::\d{2})?)\]/g;
  let match;
  while ((match = tsRe.exec(text))) add("", match[1]);

  const pathRe = /\[([^\[\]\s:]+):(\d+)\]/g;
  while ((match = pathRe.exec(text))) {
    if (/^\d+$/.test(match[1])) continue; // MM:SS already handled above
    add(match[1], match[2]);
  }
  return citations;
}

export function createRunner(options = {}) {
  const {
    state,
    opencodeBin = process.env.UNIBOT_OPENCODE_BIN || "opencode",
    cwd = DEFAULT_CWD,
    agent,
    model,
    sessionsDir,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  if (
    !state ||
    typeof state.acquireTurn !== "function" ||
    typeof state.releaseTurn !== "function"
  ) {
    throw new Error("createRunner requires a state store with acquireTurn/releaseTurn");
  }

  const sessionMap = Object.create(null);
  const sessionFile = (botId) => join(sessionsDir, `${safeBotId(botId)}.json`);

  function readSession(botId) {
    if (sessionsDir) {
      try {
        const parsed = JSON.parse(readFileSync(sessionFile(botId), "utf8"));
        const sid = parsed && (parsed.sessionID ?? parsed.sessionId ?? parsed.id);
        if (typeof sid === "string" && sid.length > 0) {
          sessionMap[botId] = sid;
          return sid;
        }
      } catch {
        /* no session file yet */
      }
    }
    if (typeof state.getSession === "function") {
      try {
        const sid = state.getSession(botId);
        if (typeof sid === "string" && sid.length > 0) {
          sessionMap[botId] = sid;
          return sid;
        }
      } catch {
        /* noop */
      }
    }
    return sessionMap[botId] ?? null;
  }

  function writeSession(botId, sessionID) {
    sessionMap[botId] = sessionID;
    if (!sessionsDir || !sessionID) return;
    try {
      mkdirSync(sessionsDir, { recursive: true });
      writeFileSync(sessionFile(botId), JSON.stringify({ sessionID }), "utf8");
    } catch {
      /* persistence is best-effort; in-memory map still tracks the session */
    }
  }

  if (sessionsDir && existsSync(sessionsDir)) {
    try {
      for (const name of readdirSync(sessionsDir)) {
        if (!name.endsWith(".json")) continue;
        try {
          readSession(name.slice(0, -5));
        } catch {
          /* skip malformed entry */
        }
      }
    } catch {
      /* skip */
    }
  }

  function runOpencode({ args, onDelta, initialSessionID }) {
    return new Promise((resolveRun) => {
      let child;
      try {
        child = spawn(opencodeBin, args, {
          cwd,
          stdio: ["ignore", "pipe", "pipe"],
          env: process.env,
        });
      } catch (error) {
        return resolveRun({
          ok: false,
          error: error.message,
          sessionID: initialSessionID ?? null,
          text: "",
        });
      }

      let lineBuf = "";
      let fullText = "";
      let sessionID = initialSessionID ?? null;
      let errorMsg = null;
      let stderrText = "";
      let timedOut = false;
      let settled = false;
      const seenParts = new Map();

      const finish = (result) => {
        if (settled) return;
        settled = true;
        resolveRun(result);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        try {
          child.kill("SIGTERM"); // never SIGKILL
        } catch {
          /* already gone */
        }
        finish({ ok: false, error: "timed out", sessionID, text: fullText });
      }, timeoutMs);

      function handleLine(rawLine) {
        const line = rawLine.trim();
        if (!line) return;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          return;
        }
        if (!ev || typeof ev !== "object") return;

        const sid = ev.sessionID ?? ev.sessionId ?? ev.part?.sessionID ?? ev.part?.sessionId;
        if (typeof sid === "string" && sid.length > 0) sessionID = sid;

        let delta = "";
        if (typeof ev.delta === "string") {
          delta = ev.delta;
        } else if (typeof ev.part?.text === "string") {
          const partId = ev.part.id;
          if (typeof partId === "string" && partId.length > 0) {
            const prev = seenParts.get(partId) ?? "";
            delta = ev.part.text.startsWith(prev) ? ev.part.text.slice(prev.length) : ev.part.text;
            seenParts.set(partId, ev.part.text);
          } else {
            delta = ev.part.text;
          }
        } else if (typeof ev.text === "string") {
          delta = ev.text;
        }

        if (delta.length > 0) {
          fullText += delta;
          if (typeof onDelta === "function") {
            try {
              onDelta(delta); // stream immediately; never buffer the whole answer
            } catch {
              /* observer errors never break the run */
            }
          }
        }

        if (ev.type === "error") {
          errorMsg =
            ev.error?.data?.message ??
            ev.error?.message ??
            ev.message ??
            JSON.stringify(ev.error ?? ev);
        }
      }

      child.stdout.on("data", (chunk) => {
        lineBuf += chunk.toString("utf8");
        for (;;) {
          const idx = lineBuf.indexOf("\n");
          if (idx === -1) break;
          const line = lineBuf.slice(0, idx);
          lineBuf = lineBuf.slice(idx + 1);
          handleLine(line);
        }
      });

      child.stderr.on("data", (chunk) => {
        stderrText += chunk.toString("utf8");
        if (stderrText.length > 200_000) {
          try {
            child.kill("SIGTERM");
          } catch {
            /* noop */
          }
        }
      });

      child.on("error", (error) => {
        clearTimeout(timer);
        finish({ ok: false, error: error.message, sessionID, text: fullText });
      });

      child.on("close", (code, signal) => {
        clearTimeout(timer);
        if (lineBuf.trim().length > 0) {
          handleLine(lineBuf);
          lineBuf = "";
        }
        if (code === 0 && !timedOut && errorMsg === null) {
          finish({ ok: true, sessionID, text: fullText });
        } else {
          const reason =
            errorMsg ||
            (timedOut
              ? "timed out"
              : signal
                ? `signal ${signal}`
                : `opencode exited with code ${code}`) ||
            stderrText.trim() ||
            "opencode failed";
          finish({ ok: false, error: reason, sessionID, text: fullText });
        }
      });
    });
  }

  async function ask({ botId, question, holder, onDelta } = {}) {
    let bId;
    try {
      bId = safeBotId(botId);
    } catch {
      return { ok: false, status: "error" };
    }

    // Turn lease FIRST — never spawn when another turn holds it.
    let lease;
    try {
      lease = await state.acquireTurn(bId, holder);
    } catch {
      return { ok: false, status: "error" };
    }
    if (!lease || lease.ok !== true) return { ok: false, status: "running" };
    const leaseId = lease.leaseId;

    try {
      let prompt;
      try {
        prompt = safePrompt(question);
      } catch {
        return { ok: false, status: "error" };
      }

      const existing = readSession(bId);
      const args = ["run", "--format", "json"];
      if (existing) args.push("--session", safeCliArg(existing, "session"));
      if (agent) args.push("--agent", safeCliArg(agent, "agent"));
      if (model) args.push("--model", safeCliArg(model, "model"));
      if (prompt.startsWith("-")) args.push("--");
      args.push(prompt);

      const result = await runOpencode({ args, onDelta, initialSessionID: existing });
      if (!result.ok) return { ok: false, status: "error" };

      const sessionID = result.sessionID || existing || null;
      if (sessionID) writeSession(bId, sessionID);

      const citations = extractCitations(result.text);
      const grounded = citations.length > 0;
      return {
        ok: true,
        answer: grounded ? result.text.trim() : NO_EVIDENCE,
        citations,
        grounded,
        sessionID,
      };
    } catch {
      return { ok: false, status: "error" };
    } finally {
      try {
        await state.releaseTurn(bId, leaseId);
      } catch {
        /* noop */
      }
    }
  }

  async function fork({ botId, holder } = {}) {
    let bId;
    try {
      bId = safeBotId(botId);
    } catch {
      return { ok: false, status: "error" };
    }

    let lease;
    try {
      lease = await state.acquireTurn(bId, holder);
    } catch {
      return { ok: false, status: "error" };
    }
    if (!lease || lease.ok !== true) return { ok: false, status: "running" };
    const leaseId = lease.leaseId;

    try {
      const parent = readSession(bId);
      if (!parent) return { ok: false, status: "error" };
      const args = ["run", "--format", "json", "--session", safeCliArg(parent, "session"), "--fork"];
      if (agent) args.push("--agent", safeCliArg(agent, "agent"));
      if (model) args.push("--model", safeCliArg(model, "model"));

      const result = await runOpencode({ args, onDelta: undefined, initialSessionID: parent });
      if (!result.ok) return { ok: false, status: "error" };

      const sessionID = result.sessionID || parent;
      writeSession(bId, sessionID);
      return { ok: true, sessionID };
    } catch {
      return { ok: false, status: "error" };
    } finally {
      try {
        await state.releaseTurn(bId, leaseId);
      } catch {
        /* noop */
      }
    }
  }

  function sessions() {
    return { ...sessionMap };
  }

  return { ask, fork, sessions };
}
