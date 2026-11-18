# Feature Plan: uni-bot-v1

**Created:** 2026-11-19
**Status:** ALIGNED — intent accepted (design brief + hydrogen design report)

## 1. Intent: The 'Why' & 'Why Not'

- **Why we are building this:**
  Uni Bot is the single-user, source-grounded study assistant specified in `docs/uni-bot.md` — a self-hosted, Rakazo-inspired conversational layer over the existing University ICM at `/home/rodri/University/`. This first APIV loop builds the **minimum useful two-pane shell**: the "Personal" bot rail on the left, the chat stream on the right. It makes the four helper identities from Kem's Glitch Orchestra (`conductor`, `frontend`, `copy`, `tests`) the visible, persistent face of the assistant, each owning one slice of the academic workflow from the spec (daily brief, Zoom ingest, Q&A/notes, grounding/doctor). The UI is a self-contained web app served locally; OpenCode/CLI tooling remains the brain behind a documented bridge interface. The design is a deliberate fusion: Rakazo's dark chat shell owns surfaces/radii/prose type, glitch-console owns the 4 pixel sprites, their exact semantic hexes, stepped 30 fps motion, and monospace citation/status chips.

- **Why Not / Explicit non-goals (What we are NOT building):**
  - NO write access from the Routine pane to systemd or Canvas: it is a read-only control surface over the existing `systemd --user` timer. The pane itself IS in scope as of 2026-11-19 (user expanded scope; supersedes the earlier first-cut non-goal).
  - NO Postgres/Graphile/Docker scheduler, cloud Durable Objects/R2, or distributed workers — single user only. Local coordination is explicitly allowed: leases, etags, locks, an append-only change log, and a local runner process (re-aligned 2026-11-19; supersedes the earlier blanket "no scheduler" wording).
  - NO Canvas writes of any kind; Canvas is read-only (`CANVAS RO` badge is visible in the rail).
  - NO unattended full-video Zoom download; `--video` stays an explicit command, never a scheduled routine.
  - NO `--paper` cream titlebars, `8px` hard offset shadows, periwinkle halftone ground, or terminal-window input ban from glitch-console — those stay in the design-pack look, not the app shell.
  - NO new model/provider dependency in v1; no credentials, tokens or Zoom passcodes in HTML, logs, or generated artifacts.
  - NO real backend calls in slice 1 — the bridge is mocked and documented; wiring `uni ask` / `uni brief` / `uni doctor` is slice 2.
  - NO build framework, bundler, or component library — plain HTML/CSS/JS, copied sprite runtime, zero npm dependencies.

## 2. Refs

- **Look/feel of an existing project we are copying:**
  - Rakazo reference screenshot (`eb873a31-...png`, attached to the brief): dark 3-pane chat with a 280–300px left "Personal" rail, `#101012`/`#0B0B0D` grounds, `#1C1C20` held bubbles, purple sent bubbles, `1px #222226` hairlines, date separators, rounded pill composer, 4px spacing rhythm, 28px pixel-ish bot avatars.
  - `multimodal/design-pack/looks/glitch-console/`: Kem's 4 exact bots and tokens — `conductor #e17c51`, `frontend #62a5ea`, `copy #dd6b95`, `tests #6fcbbf`, `--violet #7848f6`, `--yellow #f2c94c`, `--red #ee3d19`, `--mint #6fcbbf`; `sprites.js` 22×18 canvases, stepped 30 fps (`--snap 33ms`), `idle/thinking/outputing/attention` moods, conductor platform, reduced-motion guard.
  - Full design contract: `/tmp/opencode/unibot-design-thinking.md` (hydrogen / Gemini 4 Hydrogen via Antigravity) — decisive direction: **Rakazo Dark Shell + Stepped Pixel-Bot Soul**.
- **Product truth:** `docs/uni-bot.md` — hard boundaries, ICM layout, failure contract (STALE / AUTH_EXPIRED / retry once), up-to-five action brief, citation requirements, verification gates.
- **Method:** `multimodal/design-pack/references/method.md` — references before prose, 8-section style sheet, drawn do/don't pairs, comparisons beat descriptions.
- **Latest docs / best practices / gotchas researched:**
  - `glitch-console/sprites.js` is a self-contained IIFE that sets `window.Pixels` and auto-mounts on DOMContentLoaded; `<canvas data-sprite data-mood>` is the entire integration surface. Copy verbatim — do not adjust holds or rows by feel (read off reel `DeKBMCQNRXU` at 30 fps).
  - `glitch-console/tokens.css` is 442 lines and strict; the app needs its own dark-surface tokens, importing only the semantic hexes, mono font, and motion tokens.
  - `pages/agent-activity/` is the local convention for a loopback-only page + `server.mjs` + `README.md` + `test.mjs` (slice 2 bridge should follow this pattern, bind loopback only).
  - OpenCode plugin survey (this session): `opencode-agent-sidebar`, `opencode-agents-sidebar`, `opencode-sidebar-background-sessions`, `opencode-agent-intercom` are subagent-activity sidebars only; `opencode-obsidian` embeds OpenCode's web view. None is a two-pane helper-bot chat — net-new build confirmed.

## 3. Plan notes (filled by `plan`)

- **Structure, conventions, patterns to copy:**
  - New self-contained app at `pages/uni-bot/`: `index.html`, `tokens.css`, `styles.css`, `app.js`, `sprites.js` (verbatim copy), `README.md`, `test.mjs`. No npm deps, no bundler.
  - `index.html` = CSS Grid `272px minmax(0,1fr)` two-pane shell; left rail (Personal header, 4 bot rows, bottom status badge), right chat pane (floating header pill, scrollable stream, docked composer).
  - `tokens.css` = dark-surface tokens + imported semantic hexes from glitch-console; every colour/font/radius/motion value used in `styles.css` must be a token.
  - `app.js` = pure client logic: bot definitions + seed threads (data), `renderThread`, `sendMessage` (mock bridge), bot switching, chip click preview, quick-action menu, reduced-motion handling. Expose `window.UniBotBridge` with async `ask/brief/doctor` so slice 2 can replace the mock without touching UI code.
  - Bot mapping (keep identity + colour + order): Conductor `#e17c51` = Briefs & Course Lead (07:30 `uni brief`); Frontend `#62a5ea` = Zoom & Slide Ingest; Copy `#dd6b95` = Q&A & Study Notes; Tests `#6fcbbf` = Grounding & Doctor. Conductor is default active.
  - Seed thread for Conductor: today's brief with ≤5 actions, due-date ordering, and reachable `STALE` / `AUTH_EXPIRED` chip states. Each other bot has a short on-brand seed thread.
  - Copy `sprites.js` from glitch-console with `cp` — reuse as-is, no edits.
  - Commit scope: only `pages/uni-bot/**` and `.apiv/uni-bot-v1/**`; the repo has unrelated dirty paths (ports, launchers, docs) — never `git add -A`.
  - Orchestration: orchestrator writes no product code. Each dispatch writes a strict brief and delegates one fresh hy4-flash-free (opencode-go, variant high) builder via `delegate_task`; check returns against actual files on disk (Gate 2). Design review stayed with hydrogen (Antigravity). Failures route back to `align`, never to a corrective patch by the same builder.

- **Validation checks (five levels):**
  1. **Lint** — `node --check pages/uni-bot/app.js` and `node --check pages/uni-bot/sprites.js`; static token-contract test (no cream/offset-shadow literals, 4 exact bot hexes present, two-pane grid declared).
  2. **Unit** — `node --test pages/uni-bot/test.mjs`: asserts bot order/colours, ≤5 brief actions, citation-chip format `[path:line]`/`[MM:SS]`, seed data integrity, and the bridge interface shape.
  3. **Integration** — headless browser: zero console errors; 4 bot rows in order with exact colours; 4+ mounted sprite canvases; two panes present; bot switch changes header pill and thread; typing + Enter appends a violet user bubble and a grounded assistant reply with a citation chip; quick-action menu works; `<768px` rail collapses.
  4. **Manual walkthrough** — render screenshots of the default Conductor thread, a sent-message turn, and a STALE/AUTH_EXPIRED state; inspect against the Rakazo screenshot and the design contract (dark surfaces, no cream/shadow, crisp pixel bots).
  5. **Extra tours** — `prefers-reduced-motion: reduce` freezes sprites at rest and the page still renders all 4 bots; 480px narrow viewport has no horizontal overflow or clipped composer.

- **Slices / dispatch order:**
  1. `uni-bot-shell` — DONE (commit `9fc6f08`, verified `full_pass`). 7 files, mocked bridge.
  2a. `uni-bot-bridge` (PARALLEL) — owns ONLY `server.mjs`, `bridge.js`, `server.test.mjs`. Loopback HTTP server exposing `/api/ask`, `/api/brief`, `/api/doctor` over the existing `uni` CLI (`/home/rodri/University/_tools/uni.py`) + local `rg`; client adapter overrides `window.UniBotBridge` with fetch calls. Loopback bind only, bounded input/timeouts, spawn-with-args (no shell interpolation), zero credentials in responses or logs.
  2b. `uni-bot-routine` (PARALLEL) — owns ONLY `index.html`, `styles.css`, `app.js`, `routine.test.mjs`. Adds the third "Routine" pane (Active toggle, Name/Instruction, Weekdays 07:00 trigger, Test run, Run history) driven through the unchanged `UniBotBridge` contract. Must NOT touch the bottom `<script>` tags or any file owned by 2a.
  3. Integration slice — DONE (commits `73c463b` + `c6e1494`, `full_pass`): bridge.js injected by server.mjs only, README rewritten, 21/21 tests, three-pane screenshot inspected, published.
  4a. `uni-bot-state` (PARALLEL) — owns ONLY `state.mjs`, `state.test.mjs`. Local LeaseBox-shaped coordination under `~/.local/state/uni-bot/`: per-path lease with TTL + SHA-256 etag (write requires both; `409 stale` / `423 held-by-other` / `403 no-lease`), per-bot turn lease (`409 running`), and an append-only change log `{seq,op,path,etag,version,holder,at}` with cursor + drift verify. No cloud, no DB.
  4b. `uni-bot-runner` (PARALLEL) — owns ONLY `runner.mjs`, `runner.test.mjs`. Local runner spawning `opencode run --format json --session <id>` (and `--session <parent> --fork`) with ONE persistent session per bot; injectable binary via `UNIBOT_OPENCODE_BIN` for tests; `spawn` with args, safeCliArg, JSON chunk parsing, session-id capture, streamed deltas. Never invokes a model for `brief`/`doctor`.
  4c. Integration — wire `server.mjs` endpoints to state+runner (`ask` → runner with turn lease; `brief`/`doctor` stay deterministic), add a local committer replaying the change log via `git-sync guarded-commit`, update `README.md`, verify all five levels, commit scoped and publish.
  Parallel rule: file ownership is disjoint; 4a and 4b both code against the frozen state API (`acquireTurn`, `releaseTurn`, `acquireLease`, `releaseLease`, `writeArtifact`, `appendChange`, `changes`, `verifyArtifacts`). No shared-file edits.
