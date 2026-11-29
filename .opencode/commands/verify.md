---
description: Run PlotPin verification (typecheck, lint, tests)
---

Verify the working tree per `AGENTS.md` ("Verify before finishing"). Run these in order and report failures with output:

1. `npm run typecheck`
2. `npm run lint` (includes zero-network + seam-boundary rules)
3. `npm run schema:check` (schema round-trip)
4. `npm run test` (or scoped: `vitest run <path>` for $ARGUMENTS when provided)

Target scope: $ARGUMENTS (empty = whole repo).

Stop at the first red step unless asked otherwise. Do not fix — just report.
