---
description: Pick the next open issue from docs/issues
---

Find the next PlotPin issue to work on.

Definition: the next issue is a file under `docs/issues/` that does **not** have every item marked in the `## Acceptance Criteria` and `## Definition of Done` lists.

Steps:

1. List `docs/issues/*.md` sorted by filename (ascending issue number).
2. For each file, inspect the `## Acceptance Criteria` and `## Definition of Done` sections.
   - An issue is open if any checklist item in either section is unchecked (`- [ ]`).
   - An issue is complete only when every checklist item in both sections is checked (`- [x]`).
3. Select the first open issue in sorted order.
4. If an open issue exists, report:
   - file path
   - issue title (first line)
   - unchecked Acceptance Criteria items
   - unchecked Definition of Done items
5. If no open issue exists, respond exactly:

No issue left
