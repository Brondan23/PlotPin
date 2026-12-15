# Leak test matrix (pp-00015, inherited by pp-00034)

**Owner:** Dev Team PlotPin · **Status:** normative for the Player Mode boundary
**Scope:** `src/domain/playerProjection.ts` (INV-5/INV-6), the F-leak generator
(`tests/fixtures/leakCases.ts`), the player-boundary lint rule
(`tools/eslint-rules/no-gm-store-read.js`) and the type-level ghost guard.

This document is the review artifact for "every leak boundary has a test". A case id
appears both here and as the prefix of exactly one test name (MT1 enforces the
uniqueness); `tests/meta/case-matrix.test.ts` (MT1/MT2) fails the build when the two
drift apart in either direction. It is release-blocking: pp-00034 runs the suite and
treats any failure as a release stop, not a bug to triage.

## 1. Layers

| Layer | Location | Proves |
|---|---|---|
| L1 domain boundary | `tests/domain/playerProjection.test.ts` driven by `tests/fixtures/leakCases.ts` | Pin/Route/Panel/Event-Link/Map inclusion and exclusion, `journalEntryIds` filtering, party projection, freeze depth, cache semantics |
| L2 property sweep | same, 50 seeded adversarial documents | zero hidden ids, names or bodies in the serialised projection; every projected entity is legally referenced |
| L3 type-level | `tests/domain/playerProjection.types.test.ts` (also `npm run typecheck`) | `GhostPreview` is not assignable into `PlayerProjection`; `pinCardReadonly` is literal `true`; the boundary keys are frozen |
| L4 lint | `tests/meta/player-boundary-lint.test.ts` (also `npm run lint`) | GM-only store reads fail in every player-named module; GM modules stay clean |
| L5 traceability | `tests/meta/case-matrix.test.ts` (MT1) | no documented case without a test, no test id outside a matrix |

L1/L2 run on generated documents, not mocks, and the generator is validated against
the frozen schema + S3 integrity rules before each sweep. That is the realism guard:
a fixture that could not exist on disk cannot prove anything about a real campaign.

## 2. Running the suite

```bash
npm run test:leak     # L1–L4, the named release gate
npm run typecheck     # LK11's compile-time half
npm run lint          # LK12/LK16 wiring is active in CI
npm test              # includes MT1 parity for both matrices
```

CI runs all four on every push. `test:leak` is the command pp-00034 consumes; it is
deliberately separate from `npm test` so the release gate can name its proof.

## 3. Known gaps

- **No Player Mode UI exists yet.** The boundary is verified at the domain, type and
  lint seams. Rapid-toggle fuzzing (Tech Spec §5.6 verification item 2) is pp-00028;
  export/screenshot/clipboard containment (item 3) is pp-00030. Neither may weaken
  LK1–LK16 — they add render-frame assertions on top.
- **Lint scope is filename-based.** The rule covers `src/**/*[Pp]layer*` and
  `src/**/[Pp]layer/**` (basename or directory, either case). Its dynamic/reflective
  checks are scoped to store-derived expressions (syntactic taint: whole-state
  bindings, selector parameters, store-hook results), so ordinary local code —
  indexed loops, `Object.values(localMap)`, `this.setState` — stays legal; aliases
  routed through a GM helper are not tracked. A Player surface named otherwise — or
  a player module calling a GM selector exported by a GM module — is not visible to
  a per-file rule. pp-00028's poisoned-store mount test is the
  decisive guard: render Player Mode against a store containing hidden entities and
  assert no hidden id reaches the DOM. Keep player files under a player-named path
  and extend `PlayerProjection` rather than importing GM selectors.
- **F-leak follows the generated-artifact policy.** The versioned source is the
  seeded generator (`tests/fixtures/leakCases.ts`) plus CLI
  (`tests/fixtures/generateFLeak.ts` → `npm run fixture:f-leak`, and
  `-- --corpus <dir>` for the 50-document corpus + `manifest.json`) and deterministic
  manifest (`generateLeakManifest`/`serializeLeakManifest`: file names, seeds and
  SHA-256 hashes); generated `*.campaign.json` files stay gitignored (see
  `tests/fixtures/README.md`). CI compares both the default document and corpus
  bytes. `tests/fixtures/fLeak.test.ts` validates every generated document against
  the frozen schema and S3 integrity rules, and asserts manifest/determinism; LK9
  sweeps the same corpus. Ghost Preview is a runtime-only GM layer (FR-8), not a
  Campaign schema field — Tech Spec §8 reconciled 2026-12-15 (pp-00016) — so F-leak
  covers every campaign source beside a ghost and LK11/LK12 guards prove the ghost
  container cannot cross into the projection; render/export ghost tests belong to
  pp-00028–pp-00030.
- **Panel visibility is derived with an S9 override.** A Panel is included iff at
  least one referencing Pin is player-visible (union rule) and the panel is not
  force-hidden (`(panel.playerVisible === undefined || panel.playerVisible === true)`). Absent derives; `false` force-hides even on a visible Pin; `true` is a no-op and never widens visibility. Per-panel
  granularity cannot express different visibility for the same panel on different
  Pins; do not "fix" that by hiding shared panels — it drops legitimate player
  content and inverts the rule. A per-Pin override would be additive, not a change
  to the `panelIds` shape.
- **Included-body cross-references are not redacted.** The boundary filters entities,
  not GM-authored prose. A visible panel body that quotes a hidden Pin or panel title is
  included verbatim; spoiler hygiene inside an included body is the GM's responsibility.
  This is not an S9 regression — the force-hidden panel itself never enters the
  projection. A content-scanning rule would be a separate decision, not a widening of
  the entity filter.
- **Ghost Preview runtime containment is not built yet.** LK11 locks the type-level
  exclusion (container brand + element brand); opacity, non-interactivity,
  hit-testing exclusion and the kill-switch arrive with pp-00029 and need their own
  render tests there.
- **`journalEntryIds` semantics await DD-1.** rule 4 filters the field against included
  entity ids, fail-closed. If DD-1 defines journal entries as a separate collection,
  the projection must include that collection and LK7 extended; until then a genuine
  entry id (one that is not an included Pin/Route/panel/Map) is deliberately dropped
  rather than passed through.
- **P-6 is advisory here.** The projection cache is identity-keyed so mode entry is
  one computation per document, but the ≤150 ms budget on F2 is measured with
  pp-00033; LK9 sweeps 50 adversarial documents, not F2 scale.
- **Identity caching assumes immutable dispatch.** A mutation must return a new
  top-level document object; an in-place edit could serve a stale projection in the
  dangerous visible→hidden direction. pp-00019 owns that acceptance test. Do not
  swap to structural hashing — it would violate the identity-memoization contract
  and the P-6 budget.

## 4. Matrix

| ID | Case | Test |
|---|---|---|
| LK1 | hidden Pin excluded (flag absent, `false`, or field deleted); projection is pure | `tests/domain/playerProjection.test.ts` |
| LK2 | GM-only panel (hidden-only or force-hidden on a visible Pin) structurally absent, not flagged; its id is absent from projected Pin `panelIds` | same |
| LK3 | shared panel included when at least one referencing Pin is visible; `playerVisible: true` is a no-op and cannot widen a hidden-only panel | same |
| LK4 | hidden Route excluded / visible Route included | same |
| LK5 | Event Link included only when both endpoints are included | same |
| LK6 | link to an unreferenced Map or force-hidden panel excluded; link to an included Map/true-override panel included | same |
| LK7 | `journalEntryIds` filtered to included entity ids (rule 4 fail-closed; DD-1 referent open) | same |
| LK8 | `partyPosition` and visited badges project unchanged | same |
| LK9 | randomized adversarial sweep: zero hidden id/name/body in the serialised projection | same |
| LK10 | cache: identity hit, recompute for a structurally-equal new document | same |
| LK11 | INV-6: `GhostPreview` is not assignable to `PlayerProjection`; boundary keys are fixed | `tests/domain/playerProjection.types.test.ts` |
| LK12 | lint: player-module store reads fail (literal, constant-folded, store-derived dynamic and reflective shapes, whole-state acquisition); local indexed/reflective code and GM-only reads pass; rule wired at severity 2 | `tests/meta/player-boundary-lint.test.ts` |
| LK13 | maps included iff referenced by included content or the party position; panel flags never alter map inclusion; unreferenced maps absent | `tests/domain/playerProjection.test.ts` |
| LK14 | freeze depth: projection/arrays/copied Pins (including `panelIds` and `geometry`) frozen; doc-owned Panels/Routes/partyPosition not | same |
| LK15 | cache API: factory isolation vs module-singleton identity hit | same |
| LK16 | lint glob scope: player-named viewport overlay and capitalised directory enforced; GM-only `src/ui` file spared; every real player-named module covered | `tests/meta/player-boundary-lint.test.ts` |

## 5. Release-gate statement

pp-00034 includes `npm run test:leak` in the release gate. An LK failure is a release
stop of the same severity class as an INV-1 persistence failure. Deleting a test while
leaving its matrix row is caught by MT1; deleting both is caught by MT2's population
floor, and adding an `LK*` id without documenting it (or the reverse) fails the build.
