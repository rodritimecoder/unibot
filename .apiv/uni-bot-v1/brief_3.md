# Strict Brief 3 — uni-bot-v1

**Created:** 2026-11-18T15:43:19Z
**Plan:** /home/rodri/src/my-agent-skills/.apiv/uni-bot-v1/plan.md

## Target Files
- pages/uni-bot/server.mjs
- pages/uni-bot/bridge.js
- pages/uni-bot/server.test.mjs
- pages/uni-bot/index.html
- pages/uni-bot/styles.css
- pages/uni-bot/app.js
- pages/uni-bot/routine.test.mjs

## Contract
Parallel slices 2a+2b: loopback bridge (server.mjs, bridge.js, server.test.mjs) and Routine pane (index.html, styles.css, app.js, routine.test.mjs). Both builders owned disjoint files and coded against the frozen UniBotBridge contract. Gate 2 checks all 7 target files changed on disk.

## Constraints
- Implement only the target files above.
- Return against actual files; do not claim without evidence.
