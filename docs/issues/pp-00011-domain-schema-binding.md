[pp-00011] Bind domain types and validation to the frozen campaign schema

## Description

Milestone M1. Implements the domain layer on top of the frozen schema from [pp-00004]: TypeScript types mirroring `campaign.schema.v1.json` (§4.2), plus validation that runs **on load and on write** (rule S6 — both sides, no exceptions).

Scope:
- Domain types for `CampaignDoc`, `Meta`, `MapDef`, `Marker`, `Panel`, `JournalLink`, `Route`, `PartyPosition` per the frozen schema.
- Load pipeline stage 1: `parse → validate` producing typed results, never throwing into UI state.
- Writer guard: serialization path refuses to emit documents that fail validation (co-implements INV-2 with [pp-00012]).
- `playerVisible` fail-safe default handling (rule S7): unset/deleted field reads as `false`.
- `schemaVersion` handling (rule S1): unknown future major versions rejected with a readable message; minor versions forward-compatible.
- Open question DD-1 awareness: `journalLinks` modeled so a later flip to "derived projection" changes structure, not semantics (recommendation: derived; the schema keeps stored links for now).

Epic: schema. Depends on [pp-00010] and the frozen schema from [pp-00004].

*Source: Technical Specification v1.1 §4 (S1–S8), §5.1; Breakdown PP-011.*

## Acceptance Criteria

- [ ] Domain types compile against the frozen schema; a type/schema drift test (generated or handwritten) fails loudly if the schema file and types diverge.
- [ ] Loader rejects invalid documents (wrong major `schemaVersion`, missing required fields, malformed geometry) with readable error objects.
- [ ] Minor-version forward compatibility: a document with an unknown extra field loads without error (S1).
- [ ] An unset or deleted `playerVisible` reads as `false` in the domain layer (S7).
- [ ] The writer-side guard refuses serializing an invalid document (validated in unit test together with [pp-00012] infrastructure).
- [ ] Orphaned references are detected and surfaced to the integrity-check layer (implementation of quarantine itself belongs to [pp-00014]).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Unit tests cover every rejection case; fixtures F0/F1 load cleanly, adversarial fixtures from F-crash fail cleanly.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §4; Breakdown PP-011.*
