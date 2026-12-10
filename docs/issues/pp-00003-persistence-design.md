[pp-00003] Finalize and get acceptance for the persistence design specification

## Description

Stage 0 spike deliverable. "Data loss = zero" is a decision, not a measurement — this issue produces the **paper deliverable** that Stage 0 owes: the persistence design specification, accepted by PM, covering:

- Atomic write procedure: serialize to `campaign.json.tmp`, fsync file, rename to `campaign.json` (same volume; cross-volume moves forbidden), rotate previous live file into the `.bak` slot, directory fsync (POSIX). Save triggers: explicit save, 2s idle debounce, app close.
- Recovery semantics: on live-file failure attempt `.bak` (fully validated); Recovery Mode with loss summary; Safe Mode (read-only repair view) if both fail; the app never boots an empty campaign over existing files.
- Backup rotation (D15): single-slot `.bak` holding the newest file *proven hydratable* (schema + containment + no hard integrity finding; see `docs/GLOSSARY.md`); rotation metadata in `campaign.json.bak.meta`; corrupted live files preserved as `campaign.json.corrupt-<ts>` — evidence is never deleted.
- Invariants INV-1..INV-4 (crash at any instruction leaves old or new complete valid file; invalid state can never be written; no silent recovery data drop; deletion soft in session, hard only after confirmation + successful save).
- Outline of the **INV-5/INV-6 verification strategy** (player-projection property tests, rapid-toggle fuzzing, export/share leak tests) so the leak guarantees are designed alongside persistence, not after it.

*Note: this is a design paper, not implementation. Implementation is [pp-00012]+ in M1.*

Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05). PM acceptance of this paper is one of the four M0 exit criteria.

*Source: Technical Specification v1.1 §5; Breakdown PP-003.*

## Acceptance Criteria

- [x] Design paper exists in the repo (suggested `docs/design/persistence-design.md`) covering atomic write procedure, recovery semantics, backup rotation, and concurrency (single-writer lock).
- [x] The paper specifies INV-1..INV-4 as testable conditions and sketches the test approach for each (crash injection, writer guard, quarantine/report, undo semantics).
- [x] The paper contains an outline of the INV-5/INV-6 verification strategy (projection property test, toggle fuzzing, export-path leak tests).
- [x] PM acceptance is recorded (approval date, approver, conditions if any) in the paper or in the linked review artifact.

## Definition of Done

- [x] All acceptance criteria met.
- [x] The paper is reviewed word-for-word against Technical Specification v1.1 §5 by a second team member.
- [x] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §5; Breakdown PP-003.*
