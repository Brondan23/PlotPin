---
description: Pick the next open issue from docs/issues
---

Find the next PlotPin issue to work on.

Definition: the next issue is a file under `docs/issues/` that does **not** have every item marked in the `## Acceptance Criteria` and `## Definition of Done` lists.

## Issue selection rules (override filename order)

Before choosing based on filename order, check these constraints in order:

1. **Stage 0 / Milestone M0 items block everything else.** If any M0 milestone issue is open, you MUST pick from those — do not reach into M1+ until all M0 deliverables are closed. The Tech Spec (§10) defines four M0 exit artifacts: G4 measurement report ([pp-00001]), persistence design spec ([pp-00003]), frozen schema freeze ([pp-00004]), OQ6 Step 1 decision ADR ([pp-00005]). Treat all four as equal-weight blockers regardless of whether they involve code.

2. **An issue saying "no code impact" is NOT automatically low-priority.** Read its acceptance criteria fully before discarding it. "No code impact" means no changes to source files — but if an AC requires a file on disk (ADR document, fixture, specification section) that doesn't exist, the issue is still open and blocks downstream work.

3. **Cross-dependency ordering:** After handling Milestone-boundary overrides above, sort remaining candidates by their `"Depends on"` lines (found at the end of each issue's `## Description`). An issue whose dependencies are all merged into `main` takes priority over one still waiting on another open issue — but only if you confirm its deps ARE resolved via git log. Do NOT jump ahead to a dependent when its blocker hasn't landed yet.

4. **Within a milestone, prioritize infrastructure layers:** viewport/core → domain commands → UI panels/lookup/player-mode (matching build dependency order). This prevents starting a UI feature before the coordinate system exists.

Steps:

1. List `docs/issues/*.md` sorted by filename (ascending issue number).
2. For each file, inspect the `## Acceptance Criteria` and `## Definition of Done` sections.
   - An issue is open if any checklist item in either section is unchecked (`- [ ]`).
   - An issue is complete only when every checklist item in both sections is checked (`- [x]`).
3. Apply the issue selection rules (above) to determine which candidate to pick.
   - First pass: identify all open M0/Milestone issues and restrict selection to them.
   - Second pass (if no M0 issues remain): group candidates by milestone, process milestones in ascending order, and within each milestone respect dependency order from "Depends on" lines.
4. If an open issue exists, report:
   - file path
   - issue title (first line)
   - milestone (if present in the description)
   - dependence list (from "Depends on" line), noting which deps are open vs merged
   - unchecked Acceptance Criteria items
   - unchecked Definition of Done items
   - a brief justification citing which selection rule applied (M0-blocker / milestone-order / dependency-resolution / infrastructure-layer)
   - the matching `AGENTS.md` "Contracts: read on demand" row for this issue (trigger → which doc section to read)
5. If no open issue exists, respond exactly:

No issue left
