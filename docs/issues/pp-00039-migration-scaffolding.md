[pp-00039] Implement schema-version migration scaffolding (M4b readiness)

## Description

Milestone M4, P2 priority. Implements the forward-compatibility groundwork referenced in Technical Specification v1.1 §4 (S1) — sometimes called M4b preparation in the roadmap discussion:

- `schemaVersion` dispatch: a migration pipeline that walks a loaded document forward through registered step-migrations (v1 → v1.x), executed before validation at load.
- Read-forward compatibility: unknown *minor* additions load cleanly (rule S1); unknown *major* versions reject with a readable message pointing at the app version needed.
- Migrations are pure, typed functions with before/after fixtures; a migration that cannot guarantee referential integrity must abort the load into Safe Mode, never partially apply.
- Rollback friendliness: the pipeline records the original version it transformed from (in-memory metadata, not a file rewrite), so a session can refuse to overwrite a newer-version document it downgraded from (forward-compat honesty).
- No concrete future schema yet — this is the runway; the first real consumer is whichever minor bump ships first (e.g., a DD-1 resolution).

Epic: schema. Depends on [pp-00011].

*Source: Technical Specification v1.1 §4 (S1), §12 (DD-1); Breakdown PP-045.*

## Acceptance Criteria

- [ ] Migration pipeline dispatches on `schemaVersion` with a simulated migration (e.g., v1 → v1.1 fake step added in tests) walking a document forward correctly.
- [ ] Unknown-minor-field documents load (forward compat); unknown-major documents reject with a readable version message.
- [ ] Failing/integrity-breaking migrations abort into Safe Mode without partially applying (tested with a deliberately failing fake migration).
- [ ] Downgrade honesty: a document written by a newer compatible version is never silently overwritten with a lossy downgrade — the session records and refuses.
- [ ] Migration fixtures (before/after) committed and runnable in CI.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §4; Breakdown PP-045.*
