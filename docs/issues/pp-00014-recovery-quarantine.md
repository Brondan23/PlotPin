[pp-00014] Implement .bak rotation, recovery mode, and orphan quarantine

## Description

Milestone M1. Completes the Storage Seam's safety net per Technical Specification v1.1 §5.2 and §5.4:

- **Backup rotation (D15):** single-slot `campaign.json.bak` holding the newest file *proven hydratable* (schema + containment + no hard integrity finding; see `docs/GLOSSARY.md`); the previous live file must pass that check before it may displace the backup; rotation metadata (`campaign.json.bak.meta`) records the rotated file's timestamp for Recovery Mode display.
- **Recovery semantics:** on load failure of `campaign.json`, attempt `.bak` (fully validated); if it loads, enter **Recovery Mode** — the user sees what was lost (timestamp delta) and chooses **Restore backup** or **Quit** (Quit closes the window and writes nothing); if both fail, open **Safe Mode** (read-only raw-JSON view for external repair, with *Retry load*). The app never boots an empty campaign over existing files.
- **Corrupt-evidence preservation:** a corrupted live file is moved aside as `campaign.json.corrupt-<ts>` — evidence is never deleted.
- **Orphan quarantine (rule S3):** referential integrity check at load; orphaned entities are quarantined into `campaign.recovery-report.md`, never silently dropped.

Critical test surface:
- **INV-3**: recovery never drops data silently (quarantine + report).
- **INV-4**: pin/panel deletion is soft in session (undoable) and hard only after confirmation + successful save (the session-half of the undo contract lands here; UI wiring in [pp-00021]).

Epic: persistence. Depends on [pp-00012]; integrates with [pp-00013]'s stale-lock path.

*Source: Technical Specification v1.1 §5.2, §5.3 (INV-3, INV-4), §5.4; Breakdown PP-014.*

## Acceptance Criteria

- [x] `.bak` rotation stores only files that pass the rotation guard (JSON Schema + asset containment; deep S3 runs at load and quarantines per entity); the `.bak.meta` timestamp is written and displayed in Recovery Mode (tested with F-crash fixtures).
- [x] Recovery Mode flow works end-to-end: corrupted live file → `.bak` offered with a loss summary → restore or quit (Quit closes the window and writes nothing); corrupt file preserved as `campaign.json.corrupt-<ts>` (INV-3, tested).
- [x] Safe Mode opens with a read-only repair view when both live and `.bak` fail; the empty-boot prohibition is enforced (test: no code path replaces existing campaign files with a blank document).
- [x] Orphan quarantine writes `campaign.recovery-report.md` listing quarantined entities; orphans never disappear silently (INV-3, tested with F1/F-crash fixtures).
- [x] INV-4 soft-delete semantics implemented at the domain/command layer; deletion is undoable within the session and destructive only after confirm + successful save.

## Definition of Done

- [x] All acceptance criteria met.
- [x] INV-3 and INV-4 tests are part of the default CI suite.
- [x] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §5.2–§5.4; Breakdown PP-014.*
