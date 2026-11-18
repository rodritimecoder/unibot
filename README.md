# Uni Bot — slice 1 (two-pane shell)

Self-contained, zero-dependency two-pane study chat shell. Rakazo dark shell owns
surfaces and prose; `glitch-console` owns the four stepped pixel sprites, their
exact semantic hexes, and monospace citation chips.

## Open it

Either open `index.html` directly (`file://`), or serve the folder:

```sh
python3 -m http.server 8080 --directory pages/uni-bot
# then visit http://127.0.0.1:8080/
```

No npm install, bundler, or build step. Script load order is `sprites.js` then
`app.js`, after `tokens.css` and `styles.css`.

## What is real vs mocked

**Real (shipped):**

- Two-pane CSS Grid shell, left rail, four bot rows, floating header pill,
  message stream, docked composer, chips, drawer and reduced-motion handling.
- `sprites.js` is a **verbatim byte-for-byte copy** of
  `multimodal/design-pack/looks/glitch-console/sprites.js` (30 fps stepped holds,
  conductor platform, `idle`/`thinking`/`outputting`/`attention` moods).
- Static contract tests (`test.mjs`).

**Mocked (slice 1, deliberately):**

- All thread content is seeded local fixture data. Conductor opens a dated brief
  with five deterministic, due-date-ordered actions; `STALE` is visible on the
  cached item, and `AUTH_EXPIRED` is reachable via the demo controls below.
- `window.UniBotBridge.ask / brief / doctor` are async mocks returning structured
  data. No `uni` CLI, `rg`, Canvas, or Zoom call is made.
- "Run brief", "Run doctor" and "Paste Zoom URL" are local UI behaviours.

There are **no credentials** in any file here: no Canvas token, Zoom passcode,
or bearer string. `CANVAS RO` is always shown in the rail.

## UniBotBridge interface

Exposed by `app.js` and swappable without touching any rendering code. Slice 2
replaces the object on `window` before/after load; the UI only calls these three
async methods:

```js
window.UniBotBridge = {
  // -> { answer: string, leads: [{ label: "[path:line]" | "[MM:SS]", source: string }], fallback: boolean }
  async ask(question) { /* ... */ },

  // -> { fetchedAt: "HH:MM", status: "fresh" | "stale", actions: [{ due, course, title, source }] }  // <= 5 actions
  async brief() { /* ... */ },

  // -> { ok: boolean, auth: "ok" | "expired", canvas: "read-only", checks: string[] }
  async doctor() { /* ... */ }
};
```

`fallback: true` is rendered as the grounded fallback
"no local evidence found — check Canvas?" — never a fabricated source.
Every `leads[].label` must match `[path:line]` or `[MM:SS]` to render as a
citation chip; clicking a chip opens a local source preview from `source`.

`window.UniBot` is the render API used by the page and available for checks:
`render()`, `send(text)`, `switchBot(id)`, `setDemoState("stale" | "auth-expired" | "ok")`,
`setHealth(auth)`, `bots`, `briefActions`, `citeChip()`, `escapeHtml()`, `state`.

To exercise the failure states from the console:

```js
UniBot.setDemoState("stale");        // STALE chip + cached-brief wording
UniBot.setDemoState("auth-expired"); // AUTH_EXPIRED chip + red health badge
UniBot.setDemoState("ok");           // back to green
```

## Slice-2 bridge plan (not built here)

Add a small loopback-only `server.mjs` following the `pages/agent-activity/`
convention:

- `GET/POST /api/ask` — resolve the course from `subject-map.json` +
  `University/AGENTS.md`, search the ICM with local `rg`, return a grounded
  answer with `[path:line]` / `[MM:SS]` leads. If nothing resolves, return
  `fallback: true`.
- `GET /api/brief` — run `uni brief` (fixture mode for tests), rank by due date,
  deduplicate, cap at five actions, label cached snapshots `STALE`, and return
  `AUTH_EXPIRED` on Canvas 401/403. Canvas stays read-only.
- `GET /api/doctor` — run `uni doctor`: course map, CLI/skill availability,
  inbox access, auth status without revealing secrets, timer freshness.

Bind **127.0.0.1 only**; never expose on a LAN or tailnet address. Credentials
stay in the mechanism supported by `canvas-cli` / `zoom-recorder` and must never
appear in HTTP responses, brief artifacts, chat bubbles, or logs. Then replace
the three mock methods with `fetch` calls to these endpoints — the UI layer in
`app.js` needs no other change.

## Verify

```sh
node --check pages/uni-bot/app.js
node --check pages/uni-bot/sprites.js
node --test  pages/uni-bot/test.mjs
grep -c 'data-sprite' pages/uni-bot/index.html
```
