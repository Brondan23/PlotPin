# Schema v1 Freeze Review — `campaign.json`

**Status:** Complete · **Date:** 2026-11-30 · **Issue:** [pp-00004] (Stage 0 exit artifact 3/4)
**Reviewed artifacts:**

- Frozen grammar: [`schemas/campaign.schema.v1.json`](../../schemas/campaign.schema.v1.json)
- Normative source: `docs/PlotPin Technical Specification.md` v1.1 §4.2 (rules S1–S9)
- Dev schema draft (word-for-word basis): `docs/archive/PlotPin campaign.json Schema v1.md` (OQ3 draft, 2026-11-28; archived — not a contract)

**Precedence (AGENTS.md, binding):** the Technical Specification §4.2 is normative on any
conflict with the dev draft. This review is the agreed word-for-word mechanics check: every
element of the draft was compared, and each discrepancy is either resolved (adopting §4.2)
or explicitly deferred below. Nothing was resolved silently.

---

## 1. Discrepancies — dev draft vs. frozen grammar

| # | Dev draft says | Frozen grammar does | Resolution |
|---|---|---|---|
| 1 | snake_case fields (`schema_version`, `created_at`, `image_path`, `map_id`, …) | camelCase (`schemaVersion`, `createdAt`, `imagePath`, `mapId`, …) | **Resolved → §4.2.** camelCase is normative. The draft's naming is superseded. |
| 2 | UUIDv7 ids (draft §1 principle 4: "time-sortable") | UUIDv4 (S2) | **Resolved → §4.2.** S2 is explicit ("All ids UUID v4, client-generated, immutable"). Time-sortability was a draft preference, not a spec requirement; v4 is frozen. Generator-side (`nextUuid`) already emits v4 layout. |
| 3 | `meta`: `name`, `created_at`, `modified_at`, `generator{app,version}`, `export{include_private}` | `meta`: `id`, `name`, `createdAt`, `updatedAt`, `appVersion` | **Resolved → §4.2.** Draft-only keys (`generator`, `export`, `modified_at`) are *not* grammar; if present in a file they survive as unknown fields (S1 preservation). `export.include_private` semantics are covered by INV-5 (PlayerProjection), not by the manifest. |
| 4 | `maps[]`: `title`, `image_path`, `georef_path?`, `width_px`, `height_px`, `default_zoom` | `maps[]`: `name`, `imagePath`, `imageWidth`, `imageHeight`, `initialView{x,y,zoom}` | **Resolved → §4.2.** Renames per #1. `georef_path` is **absent from the grammar**: OQ6 Step 1 default is *no georeferencing*; if ever reversed it enters as a sidecar field, never in the render path — a present `georef_path` is preserved as an unknown field. The draft's `width_px/height_px` stale-cache mismatch policy (§5: "mismatch = stale cache, cheap integrity check") is **not grammar** — it is deliberately deferred to the loader-side containment/integrity checks in the storage seam (pp-00003 design, §5.2; pp-00011): a reader hunting for it in the schema will not find it, by design. |
| 5 | `markers[]`: top-level `type` + `geometry{x,y}`, `title`, `status: active\|resolved\|hidden`, `color` | `markers[]`: `name`, `category: location\|npc\|quest\|note`, flat `geometry{type,x,y}` (S4), `playerVisible?`, `visitedAt`, `panelIds`, `journalEntryIds`, timestamps | **Resolved → §4.2.** Geometry moved inside the flat discriminated union (S4; `area`/`path` reserved, additive). `status`/`color` are **not v1 grammar**: `status: hidden` conflated prep-state with player-visibility; D17 ratifies visibility as a dedicated fail-safe boolean (`playerVisible`, S7). A future prep-status field is additive and does not require touching the freeze. `color` is subsumed by the fixed 4-category palette (FR-2). |
| 6 | `panels[]`: body as separate markdown files under `panels/`, "body content is *never* duplicated in `campaign.json`"; `id` short opaque filename ids; `file_path` | `panels[]`: `id` (UUID), `title`, `bodyMarkdown` (inline), `assetPaths[]`, timestamps | **Resolved → §4.2 — the largest discrepancy.** The spec freezes panel bodies inline (`bodyMarkdown`) with `assetPaths` pointing at folder assets. The draft's file-per-panel design (and short-ID question, draft §10 item 1) is **deferred, not adopted**: it predates the D-series decisions and contradicts the frozen §4.2 example verbatim. If panel-file extraction is ever proposed, it is a schema v2 conversation under S1, not a wording fix. The folder-as-source-of-truth principle survives via `imagePath`/`assetPaths`. |
| 7 | no `journalLinks`, `routes`, `partyPosition` | present, required (arrays may be empty) | **Resolved → §4.2/D17.** The draft predates D17; routes + partyPosition + marker `playerVisible`/`visitedAt` are the ratified additions and are part of the freeze. |
| 8 | `journalLinks` shape only implied (DD-1, derived projection) | `journalLinks[]`: `id`, `fromId`, `toId`, `label` | **Resolved for the shape; DD-1 stays open.** The grammar freezes the *serialized projection* format; whether entries are derived from markdown `[[…]]` links (recommended) or author-edited is unaffected by the grammar — both write the same array. `fromId`/`toId` may reference Pins or panels (entity refs). |
| 9 | draft §6: orphaned `panel_ids` "tolerated at read time and repaired on next write … never surfaced as an error dialog" | S3: orphans are integrity defects, *reported* (`integrity:orphan-*`), never silently dropped **or silently repaired** | **Resolved → §4.2, deliberately stricter.** "Repair on next write" is silent divergence — exactly what S3 forbids. The binding (`src/domain/schema.ts`) flags orphans; the loader (pp-00011) quarantines them into `campaign.recovery-report.md`. |
| 10 | `schema_version` mechanics (§9): unknown fields accepted & preserved; additive changes stay at 1; in-memory v(N)→v(N+1) migration | identical (`schemaVersion: { const: 1 }`, `additionalProperties: true`) | **Agreed, adopted verbatim.** No discrepancy. |
| 11 | `maps` as array from day 1 (draft §10 item 3) | `maps` array (S5/D13) | **Agreed.** No discrepancy. |
| 12 | `.trash/` atomic-delete staging folder (draft §2) | not grammar (out of scope) | **Out of scope, noted.** Folder layout is the storage seam's contract (pp-00003); INV-4 soft-delete semantics are unchanged. No schema impact. |
| 13 | `.bak` rotation question (draft §10 item 2) | not grammar | **Resolved elsewhere.** D15 single-slot `.bak` is frozen in the persistence design (pp-00003); the draft's recommendation was accepted there. |

## 2. Mechanics check (word-for-word §4.2 → grammar)

Every §4.2 field was transcribed into the grammar and re-read against the spec text:

- Top level: `schemaVersion`, `meta`, `maps` (array), `markers`, `panels`, `journalLinks`, `routes`, `partyPosition` — all required; collections may be empty (except `maps`, minItems 1 — a Campaign without a Map has no coordinate space).
- `playerVisible`: optional on `markers` and `routes` (S7 fail-safe: absent reads as `false`); optional on `panels` as an S9 tri-state override (absent derives from referencing Pins, `false` force-hides, `true` is a no-op). **No `default` keyword anywhere** — the binding never injects one (absent stays absent; verified by test).
- `visitedAt`: ISO timestamp or `null` (not-visited badge semantics per D17).
- `geometry`: `oneOf` over `pointGeometry` (`type: "point"`, `x`, `y`); `area`/`path` reserved (S4), rejected in v1 with the failure pointing at the geometry node.
- `routes[].points`: array, minItems 2 (a journey needs a start and an end).
- `partyPosition`: `mapId`, `x`, `y`, `history[{mapId,x,y,at}]`.
- Ids: UUIDv4 pattern (S2, both hex cases accepted, no normalization in v1).
- Timestamps: UTC ISO-8601 date-time pattern (draft §4 "UTC ISO-8601" adopted).
- Unknown fields accepted at every level (`additionalProperties: true` — explicit at the top).

## 3. Deliberately deferred (documented, not silent)

| Item | Where | Why deferred |
|---|---|---|
| `marker.journalEntryIds` referential semantics | binding does not integrity-check it | Awaits DD-1 resolution (Event Links derived vs. author-editable); checking it against the wrong collection today would freeze a guess. The field itself is grammar (§4.2 lists it). |
| `journalLinks` derivation direction | grammar only | DD-1 open; grammar is direction-agnostic (see #8). |
| Marker prep-status / color palette fields | not grammar | Superseded by `category` + `playerVisible` (see #5); re-adding is additive under S1. |
| Georeference sidecar | not grammar | OQ6 default: no; if reversed, sidecar-only, never render path. |
| Panel bodies as files | not grammar | Deferred with #6; v2 conversation under S1 if ever proposed. |

## 4. Verification evidence

- `tests/schema/schema.test.ts` — adversarial suite: wrong `schemaVersion` (S1), non-UUID/duplicate ids (S2), reserved geometry shape (S4), missing required fields, bad enums, non-boolean `playerVisible`, short routes, non-object top level (truncation), every orphan class (S3), S7 fail-safe (unset **and deleted** read as false; binding injects no default), load→write→load round-trip (S6).
- `tests/schema/type-drift.test.ts` — handwritten drift guard: compile-time property-key and literal value-shape equality for every campaign object, plus runtime `required`-list and matching schema-node comparison against the frozen grammar (pp-00011).
- `tests/domain/load.test.ts` — parse stage 1 accepts F0/F1 cleanly at schema level, surfaces F1's planted integrity issues, preserves unknown fields and absent `playerVisible`, and rejects malformed JSON, non-objects, wrong major versions, missing required fields, and malformed geometry with readable issues (pp-00011).
- `tests/domain/serialize.test.ts` — writer guard serializes valid documents and refuses missing fields, wrong major versions, malformed geometry, orphans, and non-objects; unknown fields survive and no `playerVisible` default is materialized (pp-00011, INV-2).
- `tests/fixtures/crashCases.ts` — deterministic JSON-level F-crash cases (truncated, zero-byte, non-object, wrong-major, missing-required); filesystem crash variants remain pp-00016.
- `tests/fixtures/f0.test.ts` — F0 smoke (§8) is schema-valid and integrity-clean.
- `tests/fixtures/f1.test.ts` — F1 referential stress (§8): schema-**valid** with unknown fields and absent `playerVisible` (S1+S7), integrity-**invalid** with exactly the three planted orphans (S3), unknown fields preserved byte-for-byte.
- `tests/fixtures/f2.test.ts` — unchanged pp-00001 suite still validates against the frozen grammar; refactor of the generator onto shared seeded helpers is byte-identical (sha256 `d57a7b91…` unchanged).

## 5. Freeze declaration

`schemas/campaign.schema.v1.json` is **frozen as of 2026-11-30** (annotated in the file's `$comment`, declared in `CHANGELOG.md`, tagged `schema-v1-frozen`). Additive changes stay at `schemaVersion: 1` under S1; breaking changes require a new major and a migration decision — neither may happen quietly.

## 6. Amendment — 2026-12-14 (pp-00043 / GitHub #71)

**Status:** Accepted · **Change class:** additive S1 · **schemaVersion:** stays 1 · **Migration:** none

Adds optional `panels[].playerVisible` as an S9 tri-state override. PM decisions recorded:

1. **Tri-state** (`absent` derives from referencing Pins, `false` force-hides, `true` no-op) over a materialised default — preserves current behaviour with zero migration.
2. **Per-panel flag** for this slice; per-attachment visibility is deferred. A per-panel flag cannot express different visibility for the same panel on different Pins; a future per-Pin override would be additive and must not change the `panelIds` shape.
3. **`true` accepted as a documented no-op**, not rejected. A panel can never widen visibility by itself.

The grammar change is additive: `panels` already has `additionalProperties: true`, so pre-pp-00043 files remain valid and absent derives the existing union rule. The `panels` required list is unchanged and no `default` is added. The projection includes a panel iff a referencing Pin is player-visible and `(panel.playerVisible === undefined || panel.playerVisible === true)`; it also filters a projected Pin's `panelIds` to included panels so a force-hidden id never reaches the boundary. Rust picks the grammar up through `include_str!` (`src-tauri/core/src/schema.rs`); no Rust logic change.

Verification: TS schema tests (`tests/schema/schema.test.ts`, `tests/schema/type-drift.test.ts`), writer round-trip (`tests/domain/serialize.test.ts`), leak matrix LK2/LK3/LK6/LK9/LK13, and Rust `sc14` for the embedded grammar (panel tri-state).

**Freeze declaration update:** frozen 2026-11-30; additive pp-00043 amendment recorded 2026-12-14 under S1. Still `schemaVersion: 1`.
