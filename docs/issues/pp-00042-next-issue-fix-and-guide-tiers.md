[pp-00042] next-issue fix and AGENTS.md tiered workflow

## Description

Infrastructure slice (no issue file existed at the time; reconstructed 2026-12-11 from
git history). Two merged changes:

1. **next-issue correction** (PR #47, merged 2026-12-02, commit `cd7a313`):
   `.opencode/commands/next-issue.md` no longer skips M0 milestones and "no-code"
   issues when selecting the next slice.
2. **AGENTS.md slimming + tiered workflow** (2026-12-09, commits `2f97d14`, `b602254`):
   the agent guide was slimmed to content-based tiers (Fast/Standard/Heavy), relaxed
   branch naming, completion criteria, and the rule that pp numbers belong to issues
   only (infrastructure changes do not consume issue files by themselves — which is why
   pp-00041/pp-00042 had no files until this reconstruction).

Epic: process (infrastructure). No product code. Preceded by [pp-00041].

*Source: PR #47; commits `cd7a313`, `2f97d14`, `b602254`.*

## Acceptance Criteria

- [x] `next-issue` does not skip M0 milestones or "no-code" issues.
- [x] AGENTS.md carries the tiered workflow (Fast/Standard/Heavy), relaxed branch naming, and completion criteria.
- [x] pp numbers are issue-only; infrastructure-only changes are explicitly non-issue.

## Definition of Done

- [x] All acceptance criteria met (merged via PR #47; AGENTS.md commits on main).
- [x] Build green (documentation/command files only; no product code touched).

*Source: PR #47; commits `cd7a313`, `2f97d14`, `b602254`.*
