[pp-00004] Freeze campaign.json schema v1 including D17 additions

## Description

Stage 0 spike deliverable. The `campaign.json` v1 schema must be frozen — the third of four M0 exit artifacts. This issue produces the normative grammar file `schemas/campaign.schema.v1.json` plus a validator binding, covering the full structure from Technical Specification v1.1 §4.2 **including the D17 additions**:

- Top level: `meta`, `maps` (**array**, decision D13), `markers`, `panels`, `journalLinks`, `routes`, `partyPosition`.
- Marker: `id` (UUID), `mapId`, `name`, `category` (location|npc|quest|note), `geometry` (flat discriminated union, `point` in v1), `playerVisible` (default `false` — fail-safe: an unset field hides, never leaks), `visitedAt` (ISO timestamp or null), `panelIds`, `journalEntryIds`, timestamps.
- Routes (`playerVisible` default false, points array) and `partyPosition` (position + history).
- Schema rules S1–S8: schemaVersion from day 1 (unknown future majors rejected; minors forward-compatible); UUID v4 immutable ids; referential integrity with quarantine; discriminated geometry; maps as array; validation on load **and** write; `playerVisible` fail-safe default; freeze mechanics word-for-word.

The freeze protocol: the D17 additions (Option B, D17, party/route from the domain model) are integrated from the ratified decisions; the final word-for-word mechanics check against the dev schema draft remains part of the freeze review, exactly as agreed in the freeze reviews.

Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05). Blocks [pp-00011] and everything downstream that touches the data model.

*Source: Technical Specification v1.1 §4.2 (S1–S8), §12 (DD-1); Breakdown PP-004.*

## Acceptance Criteria

- [x] `schemas/campaign.schema.v1.json` exists and expresses the full §4.2 structure including `playerVisible`, `visitedAt`, `routes`, `partyPosition`.
- [x] A validator binding (loader-side and writer-side import) validates a sample document against the schema and rejects: wrong `schemaVersion`, orphaned references (integrity check level), missing required fields.
- [x] An unset or deleted `playerVisible` field reads as `false` (fail-safe verified by test or documented binding behavior).
- [x] Freeze review performed word-for-word against the dev schema draft (per the agreed freeze protocol), discrepancies resolved or documented.
- [x] Freeze declared in the repo (changelog entry or tag on the schema file with date).

## Definition of Done

- [x] All acceptance criteria met.
- [x] Sample fixtures F0 and F1 pass validation; adversarial documents fail with readable messages.
- [x] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §4; Breakdown PP-004.*
