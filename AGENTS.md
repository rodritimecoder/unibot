# unibot

Self-contained, zero-dependency study chat: static UI with a loopback bridge and
Routine pane. No build step, no `CONTEXT.md` (no normative schema beyond code).

## Where Things Live

| Path | Purpose |
| :--- | :--- |
| `index.html` | Shell markup and sprite slots |
| `app.js` | Chat, mock fixtures, pane wiring |
| `sprites.js` | Four stepped pixel pollinator sprites |
| `styles.css` | Layout, panes, drawers |
| `tokens.css` | Design tokens and semantic hexes |
| `bridge.js` | Live loopback fetch adapter |
| `server.mjs` | Loopback HTTP server + HTML injection |
| `state.mjs` | Client/server state model |
| `runner.mjs` | Routine job runner |
| `committer.mjs` | Git commit helper |
| `test.mjs` | Static UI contract tests |
| `readme-check.json` | Docs drift check config |

## Route by Task

| Intent | Command / Gate | Policy |
| :--- | :--- | :--- |
| Run (mock) | `python3 -m http.server 8080 --directory .` | Loopback only |
| Run (live) | `node server.mjs` | Loopback only; default port 18766 |
| Verify | `node --test *.test.mjs test.mjs` | Whole suite green before commit |
| Docs drift | `readme-check` using `readme-check.json` | Run after README edits |

## Rules

- Bind and test on loopback only (`127.0.0.1`); never expose the bridge.
- Do not fabricate citations or paths; cite only files that exist in this repo.
- No `CONTEXT.md`: this repo carries no normative schema needing a contract home.
- Keep `README.md` paths repo-relative (docs drift gate).
