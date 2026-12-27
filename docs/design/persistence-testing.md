# Persistence test matrix (pp-00012, extended by pp-00014, pp-00019, pp-00021, Campaign Chooser)

**Owner:** Dev Team PlotPin · **Status:** normative for the Storage Seam tests
**Scope:** the atomic save pipeline and load/recovery core (`src-tauri/core`), the
TypeScript seam (`src/storage`), the save/load orchestration (`src/store`), the recovery
surface (`src/ui/RecoverySurface.tsx`), the read-only Campaign Chooser directory scan,
chooser UI and last-opened Campaign memory (`src/ui/OpenCampaignPanel.tsx`,
`src/ui/useCampaignChooser.ts`), and the INV-4 deletion primitives.

This document is the review artifact for "every branch has a test". A case id appears
both here and as the prefix of exactly one test name; `tests/meta/case-matrix.test.ts`
(MT1) fails the build if the two ever drift apart.

## 1. Layers

| Layer | Location | Proves |
|---|---|---|
| L1 pure unit | `src-tauri/core/src/{schema,containment,validation,integrity,recovery_report,directory_scan,last_campaign}.rs` | schema acceptance/rejection, path containment, hydratability, quarantine classification, report/evidence naming, chooser folder listing, last-opened Campaign preference |
| L2 pipeline on a real temp dir | `src-tauri/core/src/{commit,atomic_write,load_campaign}.rs` with `ScriptedFs`/`StdFs` | operation order, rotation, receipt, every failure boundary, torn writes, fallback and restore |
| L3 real process abort | `src-tauri/core/examples/probe.rs` driven from `tests/e2e/persistence/crash.e2e.test.ts` | a killed save leaves the old *or* the new complete file |
| L4 TS unit | `tests/storage`, `tests/store`, `tests/domain`, `tests/ui` | adapter mapping, debounce/single-flight, INV-2 refusal before IPC, deletion inverses, recovery surfaces, chooser browsing, last-opened Campaign resume |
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
- **Campaign Chooser reachability.** The read-only scan skips hidden dot-folders and
  symlinks, and navigation stops at the home volume's root, so a Campaign on another
  Windows drive cannot be opened from the chooser yet. A typed-path fallback or drive
  picker is future work.
- **The crash matrix is a fixed boundary set, not a property sweep.** PE11 aborts before
  each of the eight filesystem operations. A torn tmp write is covered by simulation
  (FM3/FM11); a torn `.bak` copy is not injectable and is not exercised anywhere — see
  the `.bak` bullet below. Design §7's "≥100 permutations" sweep is therefore not
  satisfied yet; it belongs to the release gate (pp-00034), and this is recorded rather
  than implied.
- **Single writer is in-process only.** `SaveGate` serializes saves inside one app
  process. Two instances can still interleave tmp/`.bak` handling until the cross-process
  lock lands (pp-00013), which must precede exposing saving to the UI (pp-00019).
- **Rotation validation is hydratability.** `save_campaign` assesses the previous live
  file with the same rule as load: schema, containment and no hard integrity finding.
  An unhydratable live file is preserved as `.corrupt-<ts>` and never rotates into
  `.bak` (OR20, OR22); quarantine-class findings do not block rotation (OR23) and are
  repaired on load (LD4/RE4).
- **INV-2's referential half rests on the writer guard.** The core re-validates the
  schema only; S3 integrity is enforced by `serializeCampaignDoc` before IPC. The
  loader re-checks S3 after a load and refuses to hydrate on a residual finding, which
  doubles as a drift detector between the TS and Rust rule sets.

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
| SC14 | accepts absent `playerVisible`; rejects a string (S7); accepts the panel tri-state and rejects a non-boolean (S9) |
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
| OR20 | an unhydratable live file is preserved as `.corrupt-<ts>` instead of rotating into `.bak`; the existing backup and its meta are kept |
| OR21 | a hydratable live file still rotates into `.bak` and leaves no corrupt evidence |
| OR22 | a live file with a hard integrity finding (duplicate id) is preserved as `.corrupt-<ts>`; the existing backup and its meta are kept |
| OR23 | a live file with only quarantine-class findings still rotates into `.bak` |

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

### 4.7 TS adapter (`tests/storage/TauriStorageClient.test.ts`, `TauriStorageClient.attachAsset.test.ts`, `TauriStorageClient.chooser.test.ts`, `TauriStorageClient.lastCampaign.test.ts`)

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
| TA23 | invokes `attach_asset` with exactly `{ dir, fileName, dataBase64 }` |
| TA24 | returns the Campaign-relative `assets/` path from the receipt |
| TA25 | a receipt without a usable `assets/` path becomes `Transport` |
| TA26 | a typed core rejection is preserved as `StorageError` |
| TA27 | invokes `home_dir` and returns the home path; malformed payloads become `Transport` |
| TA28 | invokes `list_campaign_dir` with exactly `{ dir }` and maps folder entries |
| TA29 | malformed folder entries become `Transport` and typed core rejections are preserved |
| TA30 | invokes `last_campaign_dir` with no args and maps a remembered path or `null`; malformed payloads become `Transport` |
| TA31 | invokes `remember_campaign_dir` with exactly `{ dir }` and preserves typed core rejections |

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
| SV15 | the receipt values and the exact written bytes are propagated in the `saved` outcome |
| SV16 | an unexpected throw is reported as `error` and does not poison later saves |
| SV17 | an explicit save during an in-flight autosave writes once |

The `error` outcome (SV16) is deliberately resolved, not thrown, so the scheduler's
re-arm path is not entered for a pipeline bug. pp-00019 wires the status slice: a failed
save maps to `saving = "failed"` plus the persistent unsaved banner (UO4), otherwise a
bug would be silent instead of loud.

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
| PE16 | S9 panel tri-state (`false` / `true` / absent) survives the atomic write and reload verbatim |

### 4.11 Traceability (`tests/meta/case-matrix.test.ts`)

| ID | Case |
|---|---|
| MT1 | every documented id in the guarded matrices has exactly one test, and every test id is documented in one of them |
| MT2 | every guarded matrix is populated, and no case id appears in more than one matrix |

### 4.12 Integrity classification (`core/src/integrity.rs`)

| ID | Case |
|---|---|
| IN1 | a clean document has no findings |
| IN2 | an orphan `panelId` is quarantined, reported and removed |
| IN3 | an Event Link with a missing endpoint is quarantined with the link |
| IN4 | a duplicate id is a hard failure and is never quarantined in place |
| IN5 | a party position on a missing Map is a hard failure and is never repointed |
| IN6 | removing an orphan Pin also removes the Event Links that referenced it |

### 4.13 Recovery report and evidence (`core/src/recovery_report.rs`)

| ID | Case |
|---|---|
| RR1 | recovery sections append to one `campaign.recovery-report.md` |
| RR2 | corrupt live bytes are preserved without deleting the live file |
| RR3 | corrupt evidence names never collide within one second |
| RR4 | `.bak.meta` is read when present and tolerated when torn |
| RR5 | the report names the evidence before the corrupt copy runs |
| RR6 | a report failure aborts before any evidence copy exists |

### 4.14 Load fallback, lock reporting and restore (`core/src/load_campaign.rs`)

| ID | Case |
|---|---|
| LD1 | a clean live file is returned unchanged and writes no report |
| LD2 | a corrupt live file with a valid backup is `Recoverable`, with the rotation time and a report entry |
| LD3 | both files invalid enter `SafeMode`; both files are byte-identical afterwards |
| LD4 | orphan references are quarantined, reported with dispositions, and the live file is not rewritten |
| LD5 | duplicate ids are a hard failure and fall back to the backup |
| LD6 | a missing live file with a valid backup is `Recoverable` |
| LD7 | a missing live file and backup enter `SafeMode` with no raw text |
| LD8 | a stale lock is reported and left untouched by load |
| LD9 | an unreadable live file (I/O or encoding) falls back to the backup |
| LD11 | unknown fields survive quarantine with their key order intact |
| LD12 | a party position on a missing Map is a hard failure and falls back to the backup |
| RS1 | restore preserves the corrupt live file, commits the backup and reports both |
| RS2 | restore without a backup is rejected and writes nothing |
| RS3 | an invalid backup is rejected and the live file is untouched |
| RS4 | a restored backup loads cleanly through the same pipeline |
| RS5 | restore writes the completion report only after the commit |

### 4.15 Extended TS adapter load/recovery (`tests/storage/TauriStorageLoad.test.ts`)

| ID | Case |
|---|---|
| TA13 | invokes `load_campaign` with exactly `{ dir }` |
| TA14 | maps a loaded outcome with its warnings and lock |
| TA15 | maps a recoverable outcome with and without a rotation time |
| TA16 | maps a safeMode outcome with and without raw live text |
| TA17 | an unknown outcome kind becomes `Transport` |
| TA18 | an unknown lock state becomes `Transport` |
| TA19 | invokes `restore_campaign_backup` with exactly `{ dir }` |
| TA20 | maps a restore receipt with a corrupt file |
| TA21 | a typed restore failure is preserved |
| TA22 | a typed load failure is preserved |

### 4.16 Soft-delete commands (`tests/domain/deletion.test.ts`)

| ID | Case |
|---|---|
| DL1 | `apply ∘ inverse = identity` for every Pin and panel across F0 seeds |
| DL2 | deleting a Pin removes the Event Links that reference it |
| DL3 | restoring a Pin restores its Event Links at their original positions |
| DL4 | deleting a panel removes every `panelIds` reference |
| DL5 | restoring a panel restores every reference in place |
| DL6 | deleting a panel also removes Event Links that pointed at it |
| DL7 | deleting an entity that is not present is rejected |
| DL8 | delete → undo → redo returns to the deleted document |

### 4.17 Deletion session (`tests/store/deletionSession.test.ts`)

| ID | Case |
|---|---|
| DS1 | a soft deletion is undoable and restores the document exactly |
| DS2 | a confirmed deletion arms a save and is finalized by a successful save |
| DS3 | a failed save keeps the deletion undoable |
| DS4 | undo after confirmation cancels the pending hard delete |
| DS5 | a save of unrelated edits never hardens an unconfirmed deletion |
| DS6 | a fresh deletion needs a fresh confirmation |
| DS7 | redo re-deletes and requires confirmation again |
| DS8 | finalizing one confirmed set leaves later deletions pending |
| DS9 | an unconfirmed deletion is never present in the save view; a confirmed one is |
| DS10 | the save view keeps unrelated edits made after the soft deletion |
| DS11 | a save that began before confirmation cannot harden the deletion |
| DS12 | the undo history is capped at 100 entries |
| DS13 | a save finalizes only the confirmed set it actually wrote |

### 4.18 Campaign loader (`tests/store/campaignLoader.test.ts`)

| ID | Case |
|---|---|
| CL1 | a loaded outcome hydrates the parsed document |
| CL2 | a loaded document with residual integrity issues is refused |
| CL3 | a loaded document the domain loader rejects is drift, not a hydrate |
| CL4 | a recoverable outcome passes the summary through unchanged |
| CL5 | a safe-mode outcome exposes the raw live text read-only |
| CL6 | a storage failure is reported as `failed` with the same error |
| CL7 | a successful restore reloads the folder |
| CL8 | a failed restore does not reload or touch the offer |
| CL9 | every load decision names the folder it belongs to |

### 4.19 Session actions (`tests/store/session.test.ts`)

| ID | Case |
|---|---|
| SS1 | a loaded outcome hydrates the store and selects the first Map |
| SS2 | a recoverable outcome leaves the Campaign unhydrated |
| SS3 | a safe-mode outcome keeps the raw text and never synthesizes a Campaign |
| SS4 | a restore reloads and hydrates the restored Campaign |
| SS5 | a failed restore keeps the offer and records the error |
| SS6 | `retryLoad` reloads the folder already on the recovery surface |
| SS7 | `retryLoad` and `restoreBackup` are no-ops without a recovery surface |
| SS8 | a bridge failure is surfaced as a failed load, not a hydrate |
| SS9 | a loaded outcome keeps the observed lock without enforcing it yet |
| SS10 | the save path restores unconfirmed deletions and hardens confirmed ones (INV-4) |
| SS11 | saveNow refuses during a recovery surface and for a foreign folder; saving returns to idle |
| SS12 | a recovery decision keeps its observed lock in `status.lock` |
| SS13 | a safe-mode decision keeps its observed lock in `status.lock` |
| SS14 | an invalid decision keeps its observed lock in `status.lock` |
| SS15 | a selected Campaign folder is remembered for hydrated, recoverable, Safe Mode and load-stop decisions, but not a failed load |
| SS16 | a failed preference write does not fail opening the Campaign |
| SS17 | `dismissFailedLoad` clears only a failed load surface |

### 4.20 Recovery surface (`tests/ui/RecoverySurface.test.tsx`)

| ID | Case |
|---|---|
| RU1 | renders nothing when the Campaign is healthy |
| RU2 | Recovery Mode shows the live error, loss summary and restore/quit actions |
| RU3 | Restore backup goes through the store and hydrates on success |
| RU4 | a failed restore is shown without losing the offer |
| RU5 | Safe Mode shows the raw text read-only and offers no editor |
| RU6 | a load stop lists the domain issues and can retry |
| RU7 | Quit leaves recovery through the injected exit and writes nothing |

### 4.21 Process E2E recovery (`tests/e2e/persistence/recovery.e2e.test.ts`)

| ID | Case |
|---|---|
| RE1 | corrupt live + valid backup is recoverable and writes a report without touching either file |
| RE2 | both files invalid enter Safe Mode and leave the campaign bytes untouched |
| RE3 | restore preserves corrupt evidence and the restored file reloads |
| RE4 | F1 orphans are quarantined, reported, hydratable and the live file is not rewritten |
| RE5 | saving over an invalid live file preserves it and keeps the proven backup |
| RE6 | a stale lock is reported and never modified by load |
| RE7 | a live lock is reported and never taken over by load |
| RE8 | a stray tmp is noted and ignored by load, then removed by the next save |
| RE9 | duplicate ids are a hard failure and fall back to the backup |
| RE10 | a missing live file and backup enter Safe Mode with no blank Campaign |

### 4.22 Hydratability (`core/src/validation.rs`)

| ID | Case |
|---|---|
| HY1 | a clean document is hydratable |
| HY2 | a schema-invalid document is not hydratable |
| HY3 | a containment violation is not hydratable |
| HY4 | a hard integrity finding is not hydratable |
| HY5 | a quarantine-class finding stays hydratable and is repaired by the assessment |

### 4.23 Active Map switching (`tests/store/activeMap.test.ts`)

| ID | Case |
|---|---|
| AM1 | switching the active Map away and back preserves selection, lookup, dirty state, status, undo, deletion session and the Campaign document |
| AM2 | a Map id that is not in the Campaign is ignored |
| AM3 | switching to the already-active Map is a no-op |
| AM4 | switching without a hydrated Campaign is a no-op |
| AM5 | switching never triggers a save or autosave and leaves `dirty` false |

### 4.24 Pin commands (`tests/domain/pinCommands.test.ts`)

Pin authoring is command-shaped like deletion (pp-00019): `applyCommand` in `src/domain/commands.ts` returns the next document and the exact inverse, so create, move, edit and the visibility toggle share the GM undo stack with soft deletion.

| ID | Case |
|---|---|
| PC1 | `addPin` appends the Pin; its inverse is the deletion, and apply ∘ inverse restores the document |
| PC2 | `addPin` rejects a Pin whose id is already in the Campaign |
| PC3 | `movePin` moves only the geometry; the inverse restores the position |
| PC4 | `updatePin` renames and recategorizes in place; the inverse restores both |
| PC5 | setting `playerVisible` persists `true`, and undo keeps a previously absent field absent (S7) |
| PC6 | hiding a visible Pin writes an explicit `false`; undo restores `true` |
| PC7 | moving or editing a Pin that is not in the Campaign is rejected |
| PC8 | apply ∘ inverse = identity for every Pin and every Pin command across F0 seeds |

### 4.25 Pin commands through the store (`tests/store/pinCommands.test.ts`)

Components dispatch commands and never touch the document. The store applies the command, pushes the inverse on the one GM undo stack (mirrored in `undo`), marks the Campaign dirty and arms the 2 s idle autosave, which saves through the INV-4-aware save view.

| ID | Case |
|---|---|
| DC1 | `addPin` appends and selects the Pin, records the inverse, marks dirty and saves once after the debounce |
| DC2 | a moved Pin is restored by undo and moved again by redo |
| DC3 | a new edit clears the redo stack; a rename and a visibility change survive a save |
| DC4 | undo after a delete but before any save restores the Pin and its Event Links; the deletion waits on the redo stack |
| DC5 | edits and deletions undo in the order they happened |
| DC6 | a failed autosave keeps the Campaign dirty and is retried after the debounce |
| DC7 | nothing happens and nothing saves while no Campaign is hydrated |
| DC8 | selecting a Pin or switching Maps never arms an autosave |
| DC9 | an edit made during an autosave keeps the Campaign dirty until the next save lands |
| DC10 | a saved deletion retires that Pin's earlier history; undo does not throw and other Pins' edits stay undoable |
| DC11 | a saved add-then-delete leaves no history entry that could throw on undo |
| DC12 | `confirmDelete` is the dialog path: undo before save restores, and a successful save hardens it |

### 4.26 Authoring Process E2E (`tests/e2e/authoring/`)

The production store (commands, deletion session, saver) runs through the real
`TauriStorageClient` and the `plotpin-core` probe against real disk, then reloads
through the production loader. Playwright stays quarantined in the spikes; this
repo's E2E tier is process-level Vitest.

| ID | Case |
|---|---|
| AE1 | create, edit, move, delete, undo, save and reload a Pin through the real core |
| AE2 | a confirmed deletion is permanent on disk, cascades to its Event Links, and cannot be undone after reload |
| AE3 | create a Pin-bound panel, attach PNG/JPEG images through `attach_asset`, edit markdown, autosave and reload; both attachments read back through the production asset port |
| AE4 | move the Campaign folder, reopen it from the new location, and resolve the unchanged relative `assets/` reference through the production asset port |

### 4.27 Panel editor and asset handling (pp-00021)

Panels join the unified command, undo, deletion-session and autosave pipeline. New
and edited notes, including picked images, stay local drafts until `Save note` copies
staged images and submits one command; typing or picking never dirties the Campaign
or writes to `assets/`. The panel renderer is a security boundary: CommonMark subset
only, raw HTML dropped,
DOMPurify allowlist plus a link/image policy pass, and images restricted to declared
`assets/` paths whose bytes resolve through the Storage Seam.

**Asset path grammar** (`tests/domain/panelAssetPath.test.ts`)

| ID | Case |
|---|---|
| AP1 | accepts plain and nested `assets/` paths with supported extensions |
| AP2 | rejects paths outside `assets/`, traversal, absolute and Windows forms |
| AP3 | rejects unsupported or missing extensions and control characters |

**Panel asset port** (`tests/store/panelAssets.test.ts`)

| ID | Case |
|---|---|
| AO1 | reads an `assets/` path through the storage seam and returns a data URL |
| AO2 | refuses paths outside `assets/` without touching storage |
| AO3 | returns null when the asset is missing or there is no Campaign folder |
| AO4 | attaches picked bytes through storage and returns the core receipt path |
| AO5 | attach fails loudly without a Campaign folder and propagates storage errors |

**Panel commands** (`tests/domain/panelCommands.test.ts`)

| ID | Case |
|---|---|
| PD1 | `newPanel` fills identity and timestamps without inventing `playerVisible` (S9) |
| PD2 | `addPanel` appends the panel and attaches it to the named Pin in one command |
| PD3 | `addPanel` rejects a duplicate panel id or an unknown Pin |
| PD4 | `updatePanel` edits title, body and assets; undo restores the exact revision |
| PD5 | `updatePanel` preserves S9: absent stays absent and an explicit `false` stays `false` |
| PD6 | `updatePanel` rejects a panel that is not in the Campaign |
| PD7 | `attachPanelToPin` and `detachPanelFromPin` are exact inverses |
| PD8 | binding rejects duplicates, absent bindings and unknown entities |
| PD9 | apply ∘ inverse = identity for every panel and binding command across F0 seeds |

**Markdown renderer** (`tests/ui/panels/panelMarkdown.test.ts`)

| ID | Case |
|---|---|
| PM1 | renders the frozen CommonMark subset faithfully |
| PM2 | rendering is deterministic: same input yields identical output |
| PM3 | strips arbitrary HTML, scripts and event handlers |
| PM4 | prevents DOM clobbering and keeps only allowlisted tags/attributes |
| PM5 | images must be declared in `assetPaths` and inside `assets/` |
| PM6 | an allowed image without a resolved URL is omitted, not shown broken |
| PM7 | links allow only http(s) and internal `plotpin://entity/<uuid>` URIs |
| PM8 | GFM-only constructs are not rendered as HTML |

**Panel editor UI** (`tests/ui/panels/panelEditor.test.tsx`)

| ID | Case |
|---|---|
| PN1 | opens notes from the Pin menu, creates a new note draft and saves it into the autosave pipeline |
| PN2 | closing the editor discards a pending edit without dirtying the Campaign |
| PN3 | preview renders sanitized CommonMark from the live draft |
| PN4 | attaching an image stages its reference in the draft and saves it with the note |
| PN5 | a rejected attachment shows an alert and leaves the new note draft untouched |
| PN6 | attaches an existing note to the Pin and detaches it through undoable commands |
| PN7 | note deletion is confirm-gated, cascades panelIds and undoes exactly |
| PN8 | deletes a note directly from the Pin Notes list after confirmation |
| PN9 | deletes a note directly from Quick Lookup after confirmation and leaves the palette open |
| PN10 | opens an attached note read-only and switches to the existing editor via its Edit button |
| PN11 | toggles an attached note between Open and Close in the Notes list without footer buttons |
| PN12 | opens a note directly under the Notes-list entry that was clicked |
| PN13 | keeps existing note edits as a draft until Save note commits and autosaves |
| PN14 | cancels a new note draft without creating a note |
| PN15 | discarding a note draft with a staged image writes no asset |
| PN16 | a failed staged image preserves earlier copies and retries only remaining images |

**Projection boundary** (`tests/ui/panels/panelProjectionBoundary.test.tsx`)

| ID | Case |
|---|---|
| PV1 | renders only panels present in the `PlayerProjection`; GM-only and force-hidden panels stay absent and embedded scripts are stripped |

### 4.28 Campaign Chooser directory scan (`core/src/directory_scan.rs`)

The Campaign Chooser lists browsable subfolders through `plotpin_core::list_campaign_dir`
(read-only, metadata only) so the GM can open a Campaign with the mouse. A folder's
display name comes from `campaign.json` `meta.name` when the file parses; the scan never
validates, opens or writes a Campaign.

| ID | Case |
|---|---|
| CD1 | lists only real subfolders, skipping files and hidden folders, in alphabetical order |
| CD2 | marks a folder containing `campaign.json` as a Campaign and carries its `meta.name` |
| CD3 | a broken or nameless `campaign.json` still lists as a Campaign candidate without a name |
| CD4 | a missing or non-folder root is an `InvalidPath` |
| CD5 | symlinked folders are never offered (unix) |
| CD6 | a symlinked `campaign.json` is not read or offered as a Campaign (unix) |
| CD7 | case-only folder-name ties sort deterministically |

### 4.29 Last opened Campaign memory (`core/src/last_campaign.rs`, `src/ui/useCampaignChooser.ts`)

The app remembers the folder of the last opened Campaign in an advisory
`last-campaign.json` file in the app config directory, written atomically by the Rust
core. Startup opens that folder directly; a missing or malformed preference, or a
remembered folder whose load fails, falls back to the home directory Campaign Chooser.
Recovery, Safe Mode and load-stop outcomes remain on their recovery surface. Only
non-failed load decisions are remembered; a failed preference write never fails an open.

**Core (`core/src/last_campaign.rs`)**

| ID | Case |
|---|---|
| LC1 | remembering a folder creates the settings directory and round-trips the path |
| LC2 | a missing preference reads as `None` |
| LC3 | malformed, wrong-shape or blank preferences read as `None` |
| LC4 | remembering again replaces the previous folder and leaves no tmp file |
| LC5 | a blank folder is rejected without overwriting the previous record |
| LC6 | a settings path that is not a folder fails as `IoFailure` |
| LC7 | a missing or file Campaign path is rejected without overwriting the previous record |
| LC8 | an unreadable preference file fails as `IoFailure` |

**UI and App (`tests/ui/OpenCampaignPanel.test.tsx`, `tests/ui/AppRememberedCampaign.test.tsx`)**

| ID | Case |
|---|---|
| RM1 | opens the remembered Campaign directly without browsing the home folder |
| RM2 | starts at the home folder when no Campaign is remembered |
| RM3 | falls back to the home chooser when the remembered Campaign cannot be opened |
| RM4 | keeps a remembered recoverable Campaign on its recovery surface instead of browsing home |
| RM5 | falls back to the home chooser when reading the remembered preference fails |
| RM6 | App opens a remembered Campaign on launch and remembers a newly chosen one for the next launch |
| RM7 | keeps a remembered Safe Mode Campaign on its recovery surface |
| RM8 | keeps a remembered load-stop Campaign on its recovery surface |
