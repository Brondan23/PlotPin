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

- [x] Domain types compile against the frozen schema; a type/schema drift test (generated or handwritten) fails loudly if the schema file and types diverge.
- [x] Loader rejects invalid documents (wrong major `schemaVersion`, missing required fields, malformed geometry) with readable error objects.
- [x] Minor-version forward compatibility: a document with an unknown extra field loads without error (S1).
- [x] An unset or deleted `playerVisible` reads as `false` in the domain layer (S7).
- [x] The writer-side guard refuses serializing an invalid document in the domain layer (unit-tested here; the joint guard-plus-storage path lands with [pp-00012]).
- [x] Orphaned references are detected and surfaced to the integrity-check layer (implementation of quarantine itself belongs to [pp-00014]).

## Definition of Done

- [x] All acceptance criteria met.
- [x] Unit tests cover the rejection cases introduced here; fixtures F0/F1 load cleanly, adversarial fixtures from F-crash fail cleanly (filesystem crash variants are tracked in [pp-00016]).
- [x] Build green; related documentation/index updated (if the repo keeps one).

## Outcome

Implemented on `pp-00011-domain-schema-binding`:

- **Parse stage 1:** `src/domain/load.ts` exposes `parseCampaignJson(text)`. Structural failures (malformed JSON, wrong major version, missing required fields, malformed geometry) are returned as `rejected` with readable `ValidationIssue` objects; S3 integrity defects are surfaced on a `parsed` result for later quarantine. It never throws.
- **Writer guard:** `src/domain/serialize.ts` exposes `serializeCampaignDoc(doc)`. It validates through `validateCampaignDoc()` and refuses to emit JSON for invalid documents, preserving unknown fields and absent `playerVisible` (INV-2, S1, S7).
- **Drift guard:** `tests/schema/type-drift.test.ts` compares every campaign object's property keys and literal value shapes at compile time, and its required list plus matching schema nodes at runtime, against the frozen grammar.
- **Readable errors:** `src/domain/schema.ts` now explains unsupported `schemaVersion`, wrong JSON types, malformed geometry, and short arrays in plain language.
- **F-crash:** `tests/fixtures/crashCases.ts` supplies deterministic JSON-level crash cases (truncated, zero-byte, non-object, wrong-major, missing-required); filesystem crash variants remain with pp-00016.
- **Tests:** `tests/domain/load.test.ts` and `tests/domain/serialize.test.ts` cover acceptance, rejection, unknown-field preservation, S7, and non-throwing behavior.

Verification: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run schema:check`, and `npm run frontend:build` are green.

*Source: Technical Specification v1.1 §4; Breakdown PP-011.*
