---
description: Mark the first open issue in docs/issues as finished
---

Mark the next open PlotPin issue as finished.

Definition: an issue is **open** while a file under `docs/issues/` has any unchecked item in its `## Acceptance Criteria` or `## Definition of Done` list. An issue is **complete** only when every checklist item in both lists is checked (`- [x]`).

Steps:

1. List `docs/issues/*.md` sorted by filename ascending (issue-number order).
2. For each file in order, inspect only the `## Acceptance Criteria` and `## Definition of Done` sections.
   - An issue is open if either section contains an unchecked item (`- [ ]`).
   - Ignore checklists outside those two sections (e.g. checklists in `## Description`).
3. If no open issue exists, respond exactly:

   Everything finished

   Then stop. Do not edit any file.
4. Otherwise, take the **first** open issue in sorted order. In that file only, inside those two sections only, change every unchecked item (`- [ ]`) to checked (`- [x]`). Leave every other line, section, and file untouched — including the description and any lists outside the two sections.
5. Re-read the edited sections and confirm they contain zero unchecked items.
6. Report:
   - the file path
   - the issue title (first line)
   - how many items were marked in each section
   - confirmation that both sections are now fully checked

Do not stage, commit, or push unless explicitly asked.
