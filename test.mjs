import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(new URL("./app.js", import.meta.url), "utf8");
const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");
const tokens = readFileSync(new URL("./tokens.css", import.meta.url), "utf8");
const styles = readFileSync(new URL("./styles.css", import.meta.url), "utf8");

test("four bots declared in exact order with exact semantic hexes", () => {
  const expected = [
    ["Conductor", "#e17c51"],
    ["Frontend", "#62a5ea"],
    ["Copy", "#dd6b95"],
    ["Tests", "#6fcbbf"]
  ];
  let cursor = -1;
  for (const [name, hex] of expected) {
    const at = app.indexOf(`name: "${name}"`);
    assert.notEqual(at, -1, `${name} missing from bot definitions`);
    assert.ok(at > cursor, `${name} is out of order`);
    cursor = at;
    assert.ok(app.includes(`color: "${hex}"`), `${name} missing exact hex ${hex}`);
  }

  let htmlCursor = -1;
  for (const id of ["conductor", "frontend", "copy", "tests"]) {
    const at = html.indexOf(`data-sprite="${id}"`);
    assert.notEqual(at, -1, `${id} sprite missing from index.html`);
    assert.ok(at > htmlCursor, `${id} row is out of order in index.html`);
    htmlCursor = at;
  }
});

test("two-pane grid shell is declared", () => {
  assert.match(styles, /grid-template-columns:\s*272px minmax\(0,\s*1fr\)/);
  assert.match(styles, /height:\s*100dvh/);
  assert.match(styles, /overflow:\s*hidden/);
});

test("no cream or offset-shadow literals in token / style sheets", () => {
  const banned = ["#fef2da", "#f3e4c3", "8px 8px 0", "--shadow-card"];
  for (const [label, source] of [["tokens.css", tokens], ["styles.css", styles]]) {
    for (const literal of banned) {
      assert.ok(
        !source.toLowerCase().includes(literal.toLowerCase()),
        `${label} must not contain ${literal}`
      );
    }
  }
});

test("citation chip format [path:line] or [MM:SS] is enforced", () => {
  assert.ok(app.includes("CITE_RE"), "citation regex constant missing");
  assert.ok(app.includes("\\[[^\\]\\n]+:\\d+\\]"), "path:line pattern missing");
  assert.ok(app.includes("\\[\\d{1,2}:\\d{2}\\]"), "MM:SS pattern missing");
  assert.ok(app.includes('class="chip chip--cite"'), "citation chip renderer missing");
  assert.match(styles, /\.chip--cite\s*\{/, "citation chip style missing");
});

test("seed brief has at most five actions in deterministic due-date order", () => {
  const block = app.match(/const BRIEF_ACTIONS = \[([\s\S]*?)\];/);
  assert.ok(block, "BRIEF_ACTIONS block missing");
  const dues = Array.from(block[1].matchAll(/due:\s*"(\d{4}-\d{2}-\d{2})"/g), (m) => m[1]);
  assert.ok(dues.length > 0, "brief has no actions");
  assert.ok(dues.length <= 5, `brief has ${dues.length} actions (max 5)`);
  assert.deepEqual(dues, [...dues].sort(), "brief actions are not due-date ordered");
});

test("window.UniBotBridge exposes async ask / brief / doctor plus a render API", () => {
  assert.ok(app.includes("window.UniBotBridge = UniBotBridge"), "bridge not exposed");
  for (const signature of ["async ask(", "async brief()", "async doctor()"]) {
    assert.ok(app.includes(signature), `${signature} missing`);
  }
  assert.ok(app.includes("window.UniBot ="), "render API not exposed");
});

test("composer placeholder and quick actions are present", () => {
  assert.ok(html.includes('placeholder="Message Conductor..."'));
  for (const action of ["brief", "doctor", "zoom"]) {
    assert.ok(html.includes(`data-action="${action}"`), `${action} quick action missing`);
  }
  assert.ok(html.includes("CANVAS RO"));
});

test("no credential material is embedded in the client bundle", () => {
  for (const source of [app, html, tokens, styles]) {
    assert.ok(!/Bearer\s+[A-Za-z0-9._-]{12,}/.test(source));
    assert.ok(!/canvas[_-]?token\s*[:=]\s*["'][^"']+["']/i.test(source));
  }
});
