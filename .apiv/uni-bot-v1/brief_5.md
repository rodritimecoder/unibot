# Strict Brief 5 — uni-bot-v1

**Created:** 2026-11-18T16:03:19Z
**Plan:** /home/rodri/src/my-agent-skills/.apiv/uni-bot-v1/plan.md

## Target Files
- pages/uni-bot/state.mjs
- pages/uni-bot/state.test.mjs
- pages/uni-bot/runner.mjs
- pages/uni-bot/runner.test.mjs

## Contract
Parallel slices 4a+4b: local LeaseBox-shaped state store (leases, etags, turn leases, change log, drift verify) and OpenCode local runner (per-bot sessions, fork, streamed deltas, injectable binary). Both code against a frozen state API; no shared-file edits.

## Constraints
- Implement only the target files above.
- Return against actual files; do not claim without evidence.
