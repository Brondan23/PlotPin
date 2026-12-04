# Persistence test matrix (pp-00012)

**Owner:** Dev Team PlotPin · **Status:** normative for the Storage Seam tests
**Scope:** the atomic save pipeline (`src-tauri/core`), the TypeScript seam
(`src/storage`), and the save orchestration (`src/store/campaignSaver.ts`).

This document is the review artifact for "every branch has a test". A case id appears
both here and as the prefix of exactly one test name; `tests/meta/case-matrix.test.ts`
(MT1) fails the build if the two ever drift apart.

## 1. Layers

| Layer | Location | Proves |
|---|---|---|
| L1 pure unit | `src-tauri/core/src/{schema,containment}.rs` | schema acceptance/rejection, path containment |
| L2 pipeline on a real temp dir | `src-tauri/core/src/atomic_write.rs` with `ScriptedFs` | operation order, rotation, receipt, every failure boundary, torn writes |
| L3 real process abort | `src-tauri/core/examples/probe.rs` driven from `tests/e2e/persistence/crash.e2e.test.ts` | a killed save leaves the old *or* the new complete file |
| L4 TS unit | `tests/storage`, `tests/store` | adapter mapping, debounce/single-flight, INV-2 refusal before IPC |
| L5 process E2E | `tests/e2e/persistence` | production adapter → real core binary → real disk → production loader |

L2 runs on a **real** filesystem with a recording/failing wrapper, never an in-memory
fake: the evidence must not depend on a fake's semantics. L3/L5 observe files after a
genuine `abort()`.

## 2. Running the suite

```bash
npm run test:core          # L1–L2 (cargo test -p plotpin-core)
npm run test:persistence   # L3–L5 (builds the probe first)
npm test                   # L4 only; stays fast and Rust-free
```

CI runs all three in the `gates` job, so INV-1/INV-2 are gated on every push.

## 3. Known gaps

- **Tauri IPC transport.** L5 injects `invoke` and speaks the same envelope as Tauri, so
  everything except the transport itself is production code. A command-name/registration
  mismatch would only surface in an app-level E2E (pp-00019/pp-00034).
- **Windows/macOS runtime evidence.** The code paths are portable and the `cfg(windows)`
  branch is compile-checked, but the suite executes on Linux. Runtime evidence on the
  other platforms belongs to the packaging matrix (pp-00037).
- **The crash matrix is a fixed boundary set, not a property sweep.** PE11 aborts before
  each of the eight filesystem operations. A torn tmp write is covered by simulation
  (FM3/FM11); a torn `.bak` copy is not injectable and is not exercised anywhere — see
  the `.bak` bullet below. Design §7's "≥100 permutations" sweep is therefore not
  satisfied yet; it belongs to the release gate (pp-00034), and this is recorded rather
  than implied.
- **Single writer is in-process only.** `SaveGate` serializes saves inside one app
  process. Two instances can still interleave tmp/`.bak` handling until the cross-process
  lock lands (pp-00013), which must precede exposing saving to the UI (pp-00019).
- **`.bak` rotation copies the live file without validating it.** The paper's induction
  ("live was valid by induction") assumes a file the app itself last wrote; a
  hand-edited/corrupted live file would be rotated over the last proven-valid backup.
  Whether to validate or quarantine before rotating is a pp-00014 decision.
- **INV-2's referential half rests on one caller.** The core re-validates the schema
  only; S3 integrity is enforced by `serializeCampaignDoc` before IPC. Any future save
  path (recovery/repair in pp-00014) must go through that guard.

## 4. Matrix

### 4.1 Schema (`core/src/schema.rs`; SC17 in `core/src/atomic_write.rs`)

| ID | Case |
|---|---|
| SC1 | the frozen schema compiles (draft 2020-12) and the validator is built once |
| SC2 | accepts the minimal valid document |
| SC3 | accepts unknown fields at top level and nested (S1) |
| SC4 | rejects malformed JSON text |
| SC5 | rejects non-object roots: array, string, number, null |
| SC6 | rejects `schemaVersion` 2, 0 and `"1"` |
| SC7 | rejects each missing top-level required key |
| SC8 | rejects each missing required entity key |
| SC9 | rejects wrong scalar types (`x: "1"`, `imageWidth: 0`, `zoom: 0`, empty name, empty imagePath) |
| SC10 | rejects an unknown `category` |
| SC11 | rejects invalid geometry (area, missing `x`, string `x`) |
| SC12 | rejects duplicate `panelIds` entries (`uniqueItems`) |
| SC13 | rejects a non-v4 UUID and a malformed timestamp |
| SC14 | accepts absent `playerVisible`; rejects a string (S7) |
| SC15 | accepts `visitedAt: null` and an ISO `visitedAt` |
| SC16 | rejection detail names the failing path and rule |
| SC17 | a schema rejection performs zero filesystem operations (INV-2) |

### 4.2 Containment (`core/src/containment.rs`; CN16 in `core/src/atomic_write.rs`)

| ID | Case |
|---|---|
| CN1 | accepts `maps/x/image.png` |
| CN2 | accepts a nested relative path |
| CN3 | rejects an absolute POSIX path |
| CN4 | rejects Windows drive paths on any host |
| CN5 | rejects a UNC path |
| CN6 | rejects `..` in the middle |
| CN7 | rejects a leading `..` |
| CN8 | rejects a path that is exactly `..` |
| CN9 | rejects the empty string |
| CN10 | accepts `.`-segments |
| CN11 | accepts a not-yet-existing tail inside the folder |
| CN12 | rejects a symlink escape (unix) |
| CN13 | accepts a symlink that stays inside the folder (unix) |
| CN14 | checks `panels[].assetPaths`, not just `maps[].imagePath` |
| CN15 | one bad path rejects the whole document |
| CN16 | a containment rejection performs zero filesystem operations (INV-2) |
| CN17 | accepts unicode and space-containing relative paths |

### 4.3 Paths (`core/src/atomic_write.rs`)

| ID | Case |
|---|---|
| PA1 | derived file names are exactly `campaign.json`, `.tmp`, `.bak`, `.bak.meta` |
| PA2 | every derived path shares `dir` (cross-volume impossible) |
| PA3 | a missing `dir` is rejected |
| PA4 | a `dir` that is a file is rejected |

### 4.4 Ordering, rotation and receipt (`core/src/atomic_write.rs`)

| ID | Case |
|---|---|
| OR1 | first save runs `RemoveStaleTmp → CreateTmp → WriteTmp → SyncTmp → Rename → SyncDir` |
| OR2 | overwrite rotates (`CopyLiveToBak`, `WriteBakMeta`) before the rename |
| OR3 | the tmp file receives exactly the input bytes |
| OR4 | the live file receives exactly the input bytes |
| OR5 | no `.tmp` remains after success |
| OR6 | a stale `.tmp` is removed before the new create |
| OR7 | `.bak` equals the previous live bytes |
| OR8 | `.bak.meta` carries `rotatedAt` and `previousSize` for the rotated file |
| OR9 | a first save leaves no `.bak` and no `.bak.meta` |
| OR10 | the directory fsync runs exactly once, after the rename |
| OR11 | `receipt.bytes` equals the byte length of the input |
| OR12 | `receipt.savedAt` equals the injected clock's RFC 3339 value |
| OR13 | a first save reports `previousBakAt: null` |
| OR14 | an overwrite reports the rotation instant |
| OR15 | saving the same document twice is byte-identical |
| OR16 | an existing `.bak` is replaced by the previous live bytes |
| OR17 | unknown fields, odd whitespace and key order survive byte-for-byte |
| OR18 | empty `markers`/`panels` arrays are accepted and saved |
| OR19 | unicode, emoji and CRLF inside strings survive byte-for-byte |

### 4.5 Fault injection, INV-1 (`core/src/atomic_write.rs`)

| ID | Case |
|---|---|
| FM1 | fail before `CreateTmp`, no live: nothing written, typed error |
| FM2 | fail before `CreateTmp`, live exists: live unchanged |
| FM3 | fail during `WriteTmp` (torn), with and without a live file |
| FM4 | fail before `SyncTmp`, with and without a live file |
| FM5 | fail before `CopyLiveToBak`: live unchanged (a mid-copy failure is not injectable) |
| FM6 | fail before the rename: live unchanged and the tmp is complete |
| FM7 | fail during the rename after rotation: live old, `.bak` still valid |
| FM8 | fail at `SyncDir`: typed error **and** the new file is already complete |
| FM9 | fail removing a stale tmp: typed error, live untouched |
| FM10 | fail writing `.bak.meta`: the save still succeeds (advisory metadata) |
| FM11 | a torn tmp never reaches the live path |
| FM12 | every injected failure returns `IoFailure` whose `op` names the step |
| FM13 | no failure path leaves a partial live file |
| FM14 | after every failure one more save succeeds and leaves no stale tmp |

### 4.6 Save gate (`core/src/gate.rs`, asserted in `atomic_write.rs`)

| ID | Case |
|---|---|
| GA1 | two threads never interleave filesystem operations |
| GA2 | a failed save releases the gate |
| GA3 | the gate returns the inner receipt unchanged |
| GA4 | eight threads leave a schema-valid live file equal to one input |

### 4.7 TS adapter (`tests/storage/TauriStorageClient.test.ts`)

| ID | Case |
|---|---|
| TA1 | invokes `save_campaign` with exactly `{ dir, json }` |
| TA2 | returns the receipt on success |
| TA3 | accepts `previousBakAt: null` and a string value |
| TA4 | malformed success payloads become `Transport` errors |
| TA5 | an `InvalidPath` payload is preserved |
| TA6 | a `SchemaRejected` payload is preserved |
| TA7 | an `IoFailure` payload is preserved |
| TA8 | an unknown failure kind becomes `Transport` naming the payload |
| TA9 | a non-object rejection becomes `Transport` |
| TA10 | a thrown `Error` becomes `Transport` with its message |
| TA11 | a Tauri string rejection becomes `Transport` |
| TA12 | extra receipt fields are ignored (forward compatible) |

### 4.8 Autosave scheduler (`tests/store/autosaveScheduler.test.ts`)

| ID | Case |
|---|---|
| AS1 | does not save before the debounce window |
| AS2 | saves exactly once at the boundary |
| AS3 | a tick just before the boundary re-arms the timer |
| AS4 | ten rapid ticks produce one save |
| AS5 | a failed save re-arms the timer |
| AS6 | a tick during an in-flight save produces one follow-up save |
| AS7 | two ticks during an in-flight save coalesce into one follow-up |
| AS8 | `flush()` cancels the timer and awaits the in-flight save |
| AS9 | `flush()` with nothing pending does not save |
| AS10 | `dispose()` cancels the timer and no save follows |
| AS11 | `dispose()` during an in-flight save does not throw and schedules nothing |
| AS12 | a rejecting save is handled and the scheduler stays usable |
| AS13 | the default debounce is 2000 ms |
| AS14 | no timers remain after `dispose()` |
| AS15 | `flush()` with an armed timer during an in-flight save runs the pending save |
| AS16 | `flush()` honours a request that fired and queued behind an in-flight save |
| AS17 | an edit that lands during the flush's own save is still written |

### 4.9 Campaign saver (`tests/store/campaignSaver.test.ts`)

| ID | Case |
|---|---|
| SV1 | passes the serialized campaign and the folder to storage |
| SV2 | refuses a schema-invalid campaign without calling storage (INV-2) |
| SV3 | refuses an integrity-invalid campaign without calling storage (INV-2) |
| SV4 | reports `skipped` when no campaign is loaded |
| SV5 | reports a storage failure as `failed` with the same error |
| SV6 | two autosave requests produce one save |
| SV7 | `saveNow()` saves without waiting for the debounce |
| SV8 | `saveNow()` during an in-flight save waits and does not double-save |
| SV9 | `saveBeforeClose()` saves an armed autosave immediately and cancels it |
| SV10 | `saveBeforeClose()` during an in-flight save awaits it without a second save |
| SV11 | all three triggers write the same bytes |
| SV12 | each save re-reads the campaign |
| SV13 | `dispose()` prevents later autosaves |
| SV14 | expected failures resolve as outcomes and never throw |
| SV15 | the receipt values are propagated in the `saved` outcome |
| SV16 | an unexpected throw is reported as `error` and does not poison later saves |
| SV17 | an explicit save during an in-flight autosave writes once |

The `error` outcome (SV16) is deliberately resolved, not thrown, so the scheduler's
re-arm path is not entered for a pipeline bug. When pp-00019 wires the status slice,
`error` must map to `saving = "failed"` plus the unsaved banner — otherwise a bug would
be silent instead of loud.

### 4.10 Process E2E (`tests/e2e/persistence`)

| ID | Case |
|---|---|
| PE1 | save F0 into an empty folder; the loader reads it back |
| PE2 | overwrite: live new, `.bak` old, `.bak.meta` matches, `previousBakAt` set |
| PE3 | a schema-valid/integrity-invalid document is accepted by the core (D5) |
| PE4 | every F-crash JSON case is rejected as `SchemaRejected`, folder unchanged |
| PE5 | a traversal `imagePath` is rejected as `InvalidPath` |
| PE6 | a missing campaign folder is rejected |
| PE7 | a campaign folder that is a file is rejected |
| PE8 | the live path occupied by a directory reports `IoFailure` |
| PE9 | a pre-seeded stale `.tmp` is cleaned and the save succeeds |
| PE10 | unknown fields and absent `playerVisible` survive verbatim |
| PE11 | every boundary leaves the old or the new complete campaign |
| PE12 | the crash matrix covers both outcomes (old and new) |
| PE13 | a normal save succeeds after a crash and leaves no stale tmp |
| PE14 | an F2-scale save and reload is clean (smoke, no perf gate) |
| PE15 | unicode, emoji and markdown bodies round-trip byte-for-byte |

### 4.11 Traceability (`tests/meta/case-matrix.test.ts`)

| ID | Case |
|---|---|
| MT1 | every id in this matrix has a test, and every test id exists in this matrix |
