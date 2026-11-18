/* Static contract tests for slice 2b (Routine pane).
   Read-only checks against the four owned files; no DOM or server needed. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const dir = dirname(fileURLToPath(import.meta.url));
const read = (name) => readFileSync(join(dir, name), "utf8");

const html = read("index.html");
const css = read("styles.css");
const js = read("app.js");

test("Routine pane markup is present", () => {
  const required = [
    'id="routine"',
    'id="routineToggle"',
    'id="routineClose"',
    'id="routineActive"',
    ">Routine<",
    'id="routineName"',
    'value="Morning sweep"',
    'id="routineInstruction"',
    "When to run",
    "Australia/Sydney",
    'id="triggerList"',
    'class="trigger"',
    'id="addTrigger"',
    'id="routineTest"',
    'id="routineSave"',
    'id="routineNote"',
    "Run history",
    'id="runList"',
    "Nov 6",
    "Nov 5",
    "Nov 4",
    "7:00 AM"
  ];
  for (const needle of required) {
    assert.ok(html.includes(needle), `index.html missing: ${needle}`);
  }
  assert.match(html, /Archive[^<]*draft[^<]*summaris/i, "instruction must cover archive/draft/summary");
  assert.match(html, /class="trigger__remove"/, "trigger remove control missing");
  assert.equal((html.match(/class="run-row"/g) || []).length, 3, "expected three run-history rows");
});

test("three-pane grid is declared at >=1200px; routine is a drawer below it", () => {
  assert.match(
    css,
    /@media\s*\(min-width:\s*1200px\)\s*\{[\s\S]*?grid-template-columns:\s*272px\s+minmax\(0,\s*1fr\)\s+320px/,
    "expected 272px / 1fr / 320px grid inside min-width:1200px"
  );
  assert.match(css, /\.routine\.is-open\s*\{[^}]*translateX\(0\)/, "routine drawer open state missing");
  assert.match(css, /@media\s*\(max-width:\s*768px\)/, "narrow rail-drawer breakpoint missing");
  assert.match(css, /@media\s*\(max-width:\s*480px\)/, "480px overflow guard missing");
  assert.match(css, /@media\s*\(prefers-reduced-motion:\s*reduce\)/, "reduced-motion rules missing");
});

test("styles.css introduces no raw hex or rgb colour literals", () => {
  assert.ok(!/#[0-9a-fA-F]{3,8}\b/.test(css), "raw hex literal found in styles.css");
  assert.ok(!/\brgba?\(/.test(css), "raw rgb()/rgba() literal found in styles.css");
});

test("frozen bridge call sites are unchanged and Test run uses the bridge", () => {
  for (const needle of [
    "UniBotBridge.ask(",
    "UniBotBridge.brief(",
    "UniBotBridge.doctor(",
    "window.UniBotBridge = UniBotBridge",
    "window.UniBotBridge.brief()",
    "briefHtml(brief)",
    "renderThread()"
  ]) {
    assert.ok(js.includes(needle), `app.js missing: ${needle}`);
  }
});

test("routine controls do not write to systemd, Canvas or the filesystem", () => {
  // Read-only "CANVAS RO" / "no writes attempted" strings are intentional;
  // backend write APIs and service-manager references are not.
  const banned = [
    "systemd",
    "systemctl",
    "writeFile",
    "createWriteStream",
    "child_process",
    "spawn(",
    "exec(",
    "fetch("
  ];
  const lower = js.toLowerCase();
  for (const needle of banned) {
    assert.ok(!lower.includes(needle.toLowerCase()), `app.js must not contain: ${needle}`);
  }
  assert.ok(js.includes("saved locally"), "local-only save note missing");
  assert.match(js, /del\.addEventListener\("click", showSavedLocally\)/, "Delete must be local only");
  assert.match(js, /const RUN_HISTORY/, "deterministic run-history seed missing");
});

test("bottom script tags are unchanged and bridge.js is not yet referenced", () => {
  const scripts = [...html.matchAll(/<script\b[^>]*src="([^"]+)"[^>]*><\/script>/g)].map((m) => m[1]);
  assert.deepEqual(scripts, ["sprites.js", "app.js"]);
  assert.ok(!html.includes("bridge.js"), "integration slice owns the bridge.js tag");
});
