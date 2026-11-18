# Strict Brief 6 — uni-bot-v1

**Created:** 2026-11-18T16:05:50Z
**Plan:** /home/rodri/src/my-agent-skills/.apiv/uni-bot-v1/plan.md

## Target Files
- pages/uni-bot/server.mjs
- pages/uni-bot/committer.mjs
- pages/uni-bot/runner-integration.test.mjs
- pages/uni-bot/README.md

## Contract
Slice 4c integration: server.mjs wires ask to the opt-in OpenCode runner with 409 turn-lease refusal, adds /api/fork /api/sessions /api/changes /api/verify, keeps brief/doctor deterministic; committer.mjs replays the change log into guarded-commit with drift verify; README documents local coordination; runner-integration.test.mjs covers the wiring.

## Constraints
- Implement only the target files above.
- Return against actual files; do not claim without evidence.
