# Uni Bot — study chat with a loopback bridge and Routine pane

Self-contained, zero-dependency study chat. Rakazo's dark shell owns surfaces and
prose; `glitch-console` owns the four stepped pixel sprites, their exact semantic
hexes, and monospace citation chips. Canvas stays read-only.

## Two ways to run it

```sh
# 1. Static / mock mode — deterministic fixtures, no CLI or network calls
python3 -m http.server 8080 --directory pages/uni-bot
# visit http://127.0.0.1:8080/

# 2. Live bridge mode — fetch adapter injected by server.mjs
node pages/uni-bot/server.mjs            # binds 127.0.0.1 only, PORT default 18766
# visit http://127.0.0.1:18766/
```

No npm install, bundler, or build step. `index.html` loads `sprites.js` then
`app.js`; the live server injects `<script src="bridge.js"></script>` before
`</body>` **only** in its own HTML response, so static hosting keeps the mocks.

At desktop widths `≥1200px` the layout is three panes: 272px bot rail / chat /
320px Routine. Between 900–1199px Routine is a slide-over drawer; below 768px
the bot rail is also a drawer. Both drawers work at 480px without overflow.

## What is real vs mocked

**Real (shipped):**

- Two-pane/three-pane CSS Grid shell, four bot rows, floating header pill,
  stream, composer, citation chips, drawers, reduced-motion handling.
- `sprites.js` is a **verbatim byte-for-byte copy** of
  `multimodal/design-pack/looks/glitch-console/sprites.js` (30 fps stepped holds,
  conductor platform, `idle`/`thinking`/`outputting`/`attention` moods).
- **Live bridge** (`server.mjs`): dependency-free HTTP server, loopback only.
  - `GET /api/health` → `{status:"ok"}`
  - `POST /api/ask {question}` → `{answer, citations:[{path,locator}], grounded}`;
    calls `uni ask` / local `rg` over `/home/rodri/University`, 500-char question
    cap, 8 KB body cap, 10 s timeout, spawn-with-args (no shell interpolation).
    No evidence → `grounded:false` and an explicit "no local evidence found —
    check Canvas?" answer, never a fabricated citation.
  - `POST /api/brief [{fixture}]` → `{status, fetchedAt, actions[]}`: dedupe →
    due-date sort → cap 5; `UNAVAILABLE` on CLI failure; never writes to Canvas.
  - `POST /api/doctor` → `{status, checks[], authOk}` with secret values stripped.
  - Static path serving is confined to this directory (traversal refused).
- **Routine pane**: Active toggle, Name/Instruction, Weekdays 07:00 trigger,
  Save, and Run history. `Test run` calls `UniBotBridge.brief()` and renders
  through the existing bubble/chip renderers. Controls are a **read-only surface**
  over the `systemd --user` timer — Save is local UI state only; no systemd,
  Canvas, or filesystem writes.

**Mocked in static mode:** all thread content is seeded fixture data (Conductor
opens a 5-action brief with `STALE` visible), and `window.UniBotBridge.ask /
brief / doctor` are the in-page mocks. Set `window.UNIBOT_LIVE` / load `bridge.js`
to swap them.

There are **no credentials** in any file here: no Canvas token, Zoom passcode,
or bearer string. `CANVAS RO` is always shown in the rail.

## UniBotBridge interface (frozen)

`bridge.js` replaces the mock with `fetch()` calls and translates the server
shapes back into these exact shapes; `app.js` rendering needs no changes:

```js
window.UniBotBridge = {
  // -> { answer: string, leads: [{ label: "[path:line]" | "[MM:SS]", source: string }], fallback: boolean }
  async ask(question) { /* ... */ },

  // -> { fetchedAt: "HH:MM", status: "fresh" | "stale", actions: [{ due, course, title, source }] }
  async brief() { /* ... */ },

  // -> { ok: boolean, auth: "ok" | "expired", canvas: "read-only", checks: string[] }
  async doctor() { /* ... */ }
};
```

`fallback: true` renders "no local evidence found — check Canvas?" — never a
fabricated source. Every `leads[].label` must match `[path:line]` or `[MM:SS]`.
`window.UniBotBridge.mock` keeps the deterministic mock available for fallback.

`window.UniBot` is the render API used by the page:
`render()`, `send(text)`, `switchBot(id)`, `setDemoState("stale"|"auth-expired"|"ok")`,
`setHealth(auth)`, `bots`, `briefActions`, `citeChip()`, `escapeHtml()`, `state`.

## Verify

```sh
node --check pages/uni-bot/app.js
node --check pages/uni-bot/sprites.js
node --check pages/uni-bot/server.mjs
node --check pages/uni-bot/bridge.js
node --test  pages/uni-bot/test.mjs
node --test  pages/uni-bot/routine.test.mjs
node --test  pages/uni-bot/server.test.mjs
```

`server.test.mjs` injects a fake CLI via `UNIBOT_CLI_FAKE` — no real Canvas,
network, or `uni` calls. Verify the live server with
`curl -fsS http://127.0.0.1:18766/api/health`.
