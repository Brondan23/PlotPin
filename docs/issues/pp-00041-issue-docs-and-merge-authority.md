[pp-00041] Issue & milestone documentation, finish-issue command, merge authority

## Description

Infrastructure slice (no issue file existed at the time; reconstructed 2026-12-11 from
git history). Two merged changes:

1. **Issue-system bootstrap** (PR #46, merged 2026-12-01, commit `360f771`): added the
   `docs/issues/` slice files (pp-00001–pp-00040 set) plus the OpenCode commands
   `.opencode/commands/finish-issue.md` and `.opencode/commands/next-issue.md`, so work
   is driven by numbered issue files with acceptance criteria and a definition of done.
2. **Merge authority** (PR #65, merged 2026-12-09, commit `88db60c`): AGENTS.md now
   states merge happens only on explicit instruction — agents never merge on their own.

Epic: process (infrastructure). No product code. Followed by [pp-00042].

*Source: PR #46, PR #65; commits `360f771`, `88db60c`.*

## Acceptance Criteria

- [x] Issue files exist under `docs/issues/` with description, acceptance criteria, and definition of done per slice.
- [x] `finish-issue` and `next-issue` commands exist under `.opencode/commands/`.
- [x] AGENTS.md: merge only on explicit instruction.

## Definition of Done

- [x] All acceptance criteria met (merged via PR #46 and PR #65).
- [x] Build green (documentation/command files only; no product code touched).

*Source: PR #46, PR #65.*
