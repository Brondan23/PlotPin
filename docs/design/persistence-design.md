# PlotPin Persistence Design Specification (pp-00003)

Stage 0 spike deliverable 2 of 4 (Tech Spec v1.1 §10). Paper only —
implementation is pp-00012+ in M1. Not doing: implementation,
E2E drills, schema-freeze mechanics, or the Player Mode build —
this paper designs persistence and outlines leak verification only.
Normative sources, in conflict order:
Tech Spec v1.1 §4–§5 > Architecture & Design Doc §3.1/§5.2–§5.5 >
`campaign.json` Schema v1 draft. Decisions already frozen in
ADR-001 (Storage Seam) and ADR-003 (PlayerProjection boundary) are
restated here, not re-decided.

**Acceptance (M0 exit criterion):**

| Field | Value |
|---|---|
| Approver | PM (Brondan) |
| Date | 2026-11-30 |
| Conditions | _none recorded; any review conditions are appended here, never edited away_ |

Acceptance is the PR review of this paper (PR #43): the review
approval itself is the acceptance record; merging fills in the date
above (follow-up amend if the merge lands before the field is
filled). The paper is reviewed word-for-word against Tech Spec
v1.1 §5 before merge (DoD, §9 below).

## 1. Principle

**Data loss = zero. Atomic persistence from day 1.** A campaign is a
folder; `campaign.json` is its single source of truth, written through
exactly one pipeline, owned by exactly one process (Rust core,
ADR-001). The TypeScript `StorageClient` (`src/storage/`) is the only
door to disk and carries JSON strings + paths only — no domain types
cross IPC, so schema evolution never requires Rust changes.

```
campaign folder
├─ campaign.json        # live file (schemaVersion: 1)
├─ campaign.json.bak    # newest file proven hydratable (§4)
├─ campaign.json.bak.meta
├─ campaign.json.corrupt-<ts>   # preserved evidence, never deleted (§4)
├─ campaign.json.tmp    # write scratch (Step 3 only)
├─ campaign.lock        # single-writer lock (§6)
├─ campaign.recovery-report.md  # quarantine report (§5)
├─ maps/<map-id>/image.png|jpg|webp
└─ assets/              # panel images/attachments
```

Two hard rules, same rank: zero data loss, and **no spoiler leak**
(INV-5/6, §8). Invalid state never reaches the writer.

## 2. Atomic write procedure (normative)

### 2.1 Ordering correction

Tech Spec §5.1 lists rotation as step 4, *after* rename (step 3).
Taken literally that is unimplementable: after the rename the
previous live bytes no longer exist to rotate. The Architecture Doc
§5.2 hardened order — rotate the previous live file into `.bak`
*before* the rename — is the normative procedure below. Tech Spec
§5.1 step 4 is read as superseded by this paper (flagged for PM
word-for-word review, §9).

### 2.2 Steps

```
save_campaign(dir, json):
  1  validate(json)                    # JSON Schema (schemas/campaign.schema.v1.json); reject early
  2  containment-check every asset path in json   # canonicalize; must resolve inside dir
  3  unlink stale dir/campaign.json.tmp if present (safe: single-writer
     lock guarantees no live writer owns it; a crash may leave one);
     exclusive-create dir/campaign.json.tmp; write(json); fsync(tmp)
  4  if exists(dir/campaign.json):
       assess previous live: schema + containment + no hard integrity finding
       if hydratable:
         copy -> dir/campaign.json.bak
         write dir/campaign.json.bak.meta { rotatedAt, previousSize }   # advisory only; torn/absent meta degrades the summary, never the payload
       else:
         append dir/campaign.recovery-report.md entry   # names the planned evidence first
         copy live -> dir/campaign.json.corrupt-<ts>    # evidence, never deleted
         keep the existing .bak untouched               # proven-hydratable file is not displaced
  5  rename(tmp -> dir/campaign.json)   # atomic, same volume; cross-volume forbidden
  6  fsync_dir(dir)                     # POSIX; Windows relies on rename atomicity + .bak
  7  return SaveReceipt { savedAt, bytes, previousBakAt }
```

Rotation precondition: the previous live file is **hydratable** — the same schema
and containment checks as the incoming document, plus no hard integrity finding
(`../GLOSSARY.md`). A hand-edited, corrupted or hard-integrity-broken live file must
not overwrite the last proven-hydratable `.bak`; it is preserved as
`campaign.json.corrupt-<ts>` and the report records the disposition. Thus `.bak`
after step 4 always holds a proven-hydratable file, and **live and `.bak` are never
both non-hydratable at any instruction pointer** — the fact the INV-1 crash tests
assert (§7). Quarantine-class findings do not block rotation: the load side repairs
and reports them per entity (§5.1).

The save guard stays structural (`validate_campaign`: schema + containment), so a
schema-valid document with a hard integrity finding can still be written. It will not
hydrate on the next load, and rotation will never let it displace `.bak`: the loader
falls back to the proven backup while the bad live file stays on disk as evidence.

### 2.3 Save triggers

- Explicit save (menu/shortcut).
- 2 s idle autosave debounce: every `dispatch(command)` marks dirty
  and `AutosaveScheduler.tick()` re-arms; a new tick cancels the
  prior timer (Architecture Doc §5.5).
- App close, sequenced as: (1) if clean, close directly (release
  lock, §6); (2) if dirty, typed confirmation prompt *first* —
  if declined, stay open; (3) if confirmed, attempt a final save —
  success closes, failure keeps the app open with
  `status.saving = "failed"` and the persistent unsaved banner
  (never close-and-lose). Autosave failures at any other time set
  the same failed state and re-arm autosave — never silent.

### 2.4 Failure matrix (crash at each instruction)

| Crash point | Live | `.bak` | Outcome on next load |
|---|---|---|---|
| Before/during step 3 | old, valid | old, valid | clean load; stray `.tmp` ignored/quarantined on load, unlinked before next save (§2.2 step 3) |
| First save (no live file yet), before/during step 3 | none | none | no campaign exists yet; stray `.tmp` unlinked on next save — nothing to recover, nothing lost |
| Step 4 (copy torn) | old, valid | possibly torn | clean load from live; torn `.bak` re-validated before any use |
| Step 5 (rename) | old *or* new, both complete | new, valid | clean load; rename is atomic within one volume |
| Step 6 (dir fsync) | new, valid | valid | clean load |
| After step 7 | new, valid | valid | clean load |

No row yields a partial file as live. A torn `.bak` is never trusted
blindly: it is used only after full parse + JSON Schema validation +
containment check, exactly like the live file.

## 3. Writer guard (INV-2 by construction)

- **TS side:** the store serializes only validated state.
  `dispatch(command)` is the single choke point — no component
  mutates store state directly (lint-enforced). Serialization runs
  JSON Schema validation before the IPC call.
- **Rust side:** `save_campaign` re-validates (§2.2 step 1) and
  containment-checks (§2.2 step 2). Defense in depth: a WebView bug
  cannot write invalid state even if the TS guard fails.
- Rejected saves are typed errors (`SchemaRejected`,
  `InvalidPath`, `IoFailure`) surfaced to the status slice; the dirty
  flag stays set and autosave re-arms. **Saving invalid state is
  impossible** — there is no code path from an invalid store to a
  write call.

## 4. Backup rotation (D15)

- **Single slot.** `.bak` holds the newest file proven hydratable
  (§2.2): schema + containment + no hard integrity finding;
  quarantine-class findings may remain and are repaired on load. No
  history stack in v1 — OS/user backups own deeper history (stated in
  README).
- **Metadata:** `campaign.json.bak.meta` `{ rotatedAt, previousSize }`
  feeds the Recovery Mode summary ("backup from 14:32").
- **Corrupt evidence:** on restore, the broken live file is first
  preserved as `campaign.json.corrupt-<ts>`, then `.bak` is copied over
  live. A corrupted file is evidence — the app never deletes it.
- **Never boot empty over existing files:** if `campaign.json`
  exists (or `.bak`/`.corrupt-*` evidence exists), the app never
  synthesizes an empty campaign; it loads, recovers, or hard-stops
  (§5). This is a release-blocking behavior, not a UX preference.

## 5. Recovery semantics

### 5.1 Load pipeline

```
load_campaign(dir):
  0  note stray dir/campaign.json.tmp if present (report entry only;
     never read, never acted on — unlinked on next save, §2.2 step 3)
  1  inspect lock (campaign.lock: pid + timestamp; §6) and report it
     as none | live | stale | unreadable — load never acquires, takes
     over or deletes a lock; takeover stays an explicit command
  2  read dir/campaign.json -> parse -> JSON Schema validate
     -> containment-check every referenced path (imagePath, assetPaths);
        reject .. traversal and symlink escapes as InvalidPath
     (a live-file containment failure is a live failure: it triggers
     the .bak fallback below, exactly like a parse/validate failure)
     -> referential-integrity check (orphans quarantined, S3)
     -> hydrate store
  3  on any live failure (parse, validate, containment, integrity)
     -> read dir/campaign.json.bak
     -> fully validate: parse -> JSON Schema validate -> containment
        check -> integrity check (.bak that fails any step is
        treated as no .bak)
```

Outcomes: **clean load** (hydrated), **Recoverable** (`.bak` fully
validated and offered with its rotation time; nothing is written until
the user explicitly restores), or **Safe Mode** (neither file valid; the
raw live text is returned read-only). A broken folder or bridge is a
typed failure. Never partial state flagged as loaded. Every recovery,
quarantine or Safe Mode outcome appends its disposition to
`campaign.recovery-report.md`; a clean load writes no report entry.

**Quarantine vs. fallback boundary (integrity).** Integrity findings
are either (a) *quarantine-and-continue*: orphan references
(Pin/panel/link pointing at a missing entity — including a single
Pin with a dangling `mapId`) and dangling `panelIds` —
each quarantined into `campaign.recovery-report.md` (S3, §5.2) and
the store hydrates from the live file; or (b) *hard integrity
failure*: the store cannot hydrate coherently (e.g., duplicate IDs,
or `maps[]` absent/empty such that no valid view exists at all) —
treated as a live failure, triggering the `.bak` fallback (step 3)
*and* a report entry. Case (a) never falls back; case (b) never
hydrates in place. Unknown fields are preserved verbatim, not
quarantined (schema draft §9 rule 1: no user-data laundering).

### 5.2 Modes

- **Recovery Mode** (`.bak` valid): banner states the live error and
  the backup's age/Δ ("Live file corrupt at …; backup from 14:32").
  User chooses: *Restore backup* (report entry first, preserve corrupt
  live as `.corrupt-<ts>`, commit `.bak` to live, reload) or *Quit*
  (close the window, write nothing).
- **Safe Mode** (both invalid): read-only repair view with the raw
  JSON. External repair, then *Retry load*. Nothing is auto-written.
- **Quarantine + report (INV-3):** orphans and integrity failures
  (S3, F1-style) are quarantined into
  `campaign.recovery-report.md` with per-item reason and disposition,
  per the boundary in §5.1 (quarantine-and-continue vs. fallback) —
  either way, nothing is dropped silently. Unknown fields are kept
  verbatim, never injected into the report (they are not defects).
  The report is the record, and it survives session restart.

Acceptance sentence for the whole tree: **no branch leaves the folder
with fewer valid bytes than it found.**

## 6. Concurrency (single-writer lock)

- `campaign.lock` holds host, PID, start/heartbeat timestamps and an ownership
  token. `core/src/lock.rs` owns create, heartbeat, takeover and release.
- **Current load behavior (pp-00014):** load only *inspects* the lock and reports
  `none | live | stale | unreadable`; it never acquires, takes over or deletes a
  lock. Blocking a second writer and the takeover prompt are pp-00013 work, so
  until then nothing prevents a second instance from writing — this document does
  not claim otherwise.
- **Stale detection:** same-process uses the in-memory monotonic heartbeat
  instant (not serialized); cross-process falls back to wall-clock age beyond
  24 h (Tech Spec §5.5). The explicit cross-process PID-liveness probe from the
  spec is not implemented; the trade-off is recorded in ADR-005.
- Lock is released on clean exit; a crash leaves a lock that the next launch
  treats as stale after 24 h — never deleted unconditionally.

## 7. INV-1..INV-4 as testable conditions

Each invariant is stated as a condition a test can falsify, with the
test approach sketched (implementation pp-00012+, M1).

| ID | Testable condition | Test approach |
|---|---|---|
| **INV-1** | For every instruction pointer in §2.2, a crash there leaves old *or* new complete valid `campaign.json` (never partial), and at least one of live/`.bak` valid. | Native crash-injection harness: kill the Rust core mid-pipeline at injected syscall boundaries × ≥100 permutations (Architecture Doc §6); property test asserts the §2.4 matrix on every run. Fixture: F-crash. |
| **INV-2** | No store state failing JSON Schema validation can reach a write call, from either TS or IPC. | Negative tests: feed schema-invalid / containment-violating payloads to `save_campaign` and to the TS serializer; assert rejection + typed error + dirty flag retained. Round-trip suite: valid fixture (F0/F2) survives load→save→load semantically equivalent (byte-stable for generated fixtures). |
| **INV-3** | Every recovery and integrity event produces a `campaign.recovery-report.md` entry *before* any byte changes; nothing is dropped without a named disposition. | Golden tests on F-crash + F1: truncated/zero-byte/schema-invalid live, both-invalid, orphaned references. Assert report contents, `.corrupt-<ts>` preservation, and that Safe Mode writes nothing. |
| **INV-4** | Pin/panel deletion is soft in session (undoable); it becomes hard only after user confirmation *and* a successful save of the post-delete state. | Command-level tests: delete → undo restores identity (apply ∘ inverse = identity property test, Architecture Doc fork D2); delete → save-failure keeps the entity recoverable; delete → confirm → successful save removes it from disk. Saved note edits commit as one command and share the same inverse path. Undo cap 100. |

## 8. INV-5/INV-6 verification strategy (outline)

Per Tech Spec §5.6; designed now, implemented with the Player Mode
work. The leak guarantees are designed alongside persistence, not
after it — a spoiler leak is a data-loss-class event.

- **Single boundary (INV-5):** Player Mode renders exclusively from
  `projectPlayerView(doc): PlayerProjection`
  (`src/domain/playerProjection.ts`, pure + memoized, computed per
  mode entry / dispatch delta — never per frame). Only
  `playerVisible === true` Pins/routes, `partyPosition`, visited
  badges, panel bodies of visible Pins (union rule, minus an S9
  force-hidden panel), Event Links whose endpoints are both included,
  and maps referenced by included content or the party position are
  present; GM-only bodies are structurally absent, not flagged. Lint
  forbids Player Mode components reading `store.campaign`,
  `store.deletionSession.doc` or `store.undo` (including computed and
  reflective shapes); no CSS-hiding, no component branching on the flag.
  Pin/route `playerVisible` defaults to `false` (S7) — any path
  materializing a default of `true` is a defect; panels use the S9
  tri-state (absent derives, `false` force-hides, `true` no-op). The
  2026-12-11 ADR-003 amendment and its 2026-12-14 pp-00043 amendment are
  the normative boundary description.
- **Ghost containment (INV-6):** Ghost Preview is a *typed* declared
  exception at the projection boundary (not a comment-only promise):
  GM Mode only, 15% opacity, non-interactive, excluded from
  hit-testing, behind the global top-bar kill-switch.
- **Test classes (all release-blocking, same severity as INV-1):**
  1. Property sweep: randomized docs (F-leak adversarial mixes —
     nested GM-only panels linked from visible Pins, border cases of
     derived projections) ⇒ projection contains zero entities with
     `playerVisible === false`, including nested panel bodies and
     link targets.
  2. Rapid-toggle fuzzing: hammering GM↔Player must never surface a
     GM-only frame (assertion via per-frame projection snapshots).
     Projection build ≤150 ms on F2 (advisory, P-6).
  3. Export/share leak tests: screenshot, image export, and any
     clipboard payload in Player Mode read the projection; ghost
     previews never reach them (ghost-ON leak test, FR-8).
- **Frozen copy coupling:** the UX string "Nothing was lost" ships
  only once INV-1..3 tests are green (Tech Spec §5.6 item 4).

## 9. Open items for PM (flagged, not decided unilaterally)

| # | Item | Default in this paper |
|---|---|---|
| 1 | Tech Spec §5.1 rotation-after-rename ordering (§2.1) | Architecture Doc order (rotate before rename) is normative; request Tech Spec erratum. |
| 2 | Stale-lock threshold (DD-4) | Resolved by Tech Spec §5.5: 24 h dual-clock (ADR-005); DD-4's 72 h is superseded. |
| 3 | UX copy "Nothing was lost" | Frozen until INV-1..3 green (§8). |
| 4 | Roadmap dating FLAG (Tech Spec §12) | Unchanged; needs PM confirmation before Stage 1 scheduling locks. |

## 10. DoD checklist (pp-00003)

- [x] Paper exists at `docs/design/persistence-design.md`: atomic write,
      recovery semantics, backup rotation, concurrency (§2/§4/§5/§6).
- [x] INV-1..INV-4 as testable conditions with test sketches (§7).
- [x] INV-5/INV-6 verification strategy outline (§8).
- [x] PM acceptance recorded (§Acceptance table — approved 2026-11-30
      on PR #43 review).
- [x] Second-team-member word-for-word review against Tech Spec v1.1 §5
      (design review of this paper, 2026-11-30: overall SOUND,
      §5.1–§5.7 all traced; findings closed in f944fb6).
- [x] Related index updated: `docs/spike/README.md`, `README.md`.

## 11. Implementation note (pp-00012)

The pipeline in §2.2 is implemented in `src-tauri/core` (crate `plotpin-core`) as a
single public function, `save_campaign(dir, json)`. Two details worth recording:

- **Paths are derived, never accepted.** `CampaignPaths::for_dir` builds every path
  from the campaign folder, so a cross-volume rename cannot be expressed (§2.2 step 3).
- **`.bak.meta` is advisory.** A failure to write it degrades the recovery summary
  (§4) but never fails the save; a torn `.bak` is tolerated and validated before use
  in pp-00014.

The test matrix that proves INV-1/INV-2 lives in
[`persistence-testing.md`](./persistence-testing.md).

## 12. Implementation note (pp-00014)

Recovery, quarantine and the INV-4 session primitives are implemented as follows:

- **Load reports, never acquires.** `load_campaign` inspects `campaign.lock` and
  returns `LockStatus` (`none` / `live` / `stale` / `unreadable`) with the outcome;
  the store keeps it on `status.lock` for a hydrated load and in the recovery
  state otherwise. Read-only enforcement and the takeover prompt are pp-00013;
  pp-00014 deliberately adds no write gate (LD8, RE6, RE7).
- **Reader-side S3.** `core/src/integrity.rs` classifies findings into quarantine
  (dangling Pin→Map, Pin→panel, Event Link endpoint, Route/party Map) and hard
  failure (duplicate ids). Quarantine rewrites the in-memory document, appends one
  disposition line per finding to `campaign.recovery-report.md`, and hydrates; a
  hard failure falls back to `.bak` (LD4/LD5/RE4/RE9). The TypeScript loader keeps
  its own S3 check and refuses to hydrate on a residual finding, so the two rule
  sets cannot drift silently.
- **Evidence before bytes.** `core/src/recovery_report.rs` owns the report and the
  collision-safe `campaign.json.corrupt-<ts>` naming. Restore appends the report
  entry naming the evidence, preserves the corrupt live file, then commits the
  validated backup through the same tmp/fsync/rename shape as a save; a completion
  entry follows the commit (RS1–RS4, RE3).
- **Rotation is gated.** A save assesses the previous live file through the same
  hydratability rule as load (schema + containment + no hard integrity finding)
  before rotating it into `.bak`; an unhydratable live file becomes corrupt evidence
  and the existing backup survives (OR20–OR23, RE5). Quarantine-class findings do not
  block rotation.
- **Store surfaces.** `store/campaignLoader.ts` maps the seam outcome to one session
  decision — `hydrated | recoverable | safeMode | invalid | failed`; `store/index.ts`
  projects it into the session slices, and `ui/RecoverySurface.tsx` renders
  Recovery/Safe Mode/load stops. Recovery Mode shows the loss summary and offers
  *Restore backup* or *Quit*; Quit closes the window and writes nothing. Safe Mode
  exposes the raw text read-only, offers no save, and keeps *Retry load* for external
  repair.
- **INV-4 session half.** `domain/deletion.ts` defines delete/restore with exact
  inverses and cascades; `store/deletionSession.ts` keeps the inverses (capped at 100)
  in two sets: `pending` (unconfirmed) and `confirmedPending` (confirmed, awaiting a
  save). `documentForSave` restores only `pending`, so an autosave triggered by an
  unrelated edit cannot persist an unconfirmed deletion early. `markSaveSucceeded`
  compares the exact bytes the seam wrote with the current save view: only a match
  hardens the confirmed set, and a save that lands while a newer deletion is
  unconfirmed hardens just the set it wrote (DS1–DS13). UI wiring lands in pp-00021,
  as scoped.

The complete case matrix (HY, LD, RS, IN, RR, OR20–23, TA13–22, DL, DS, CL, SS, RU, RE)
lives in [`persistence-testing.md`](./persistence-testing.md).

## 13. Implementation note (architecture deepening, 2026-12-10)

Three ambiguities in the persistence path now have one owner each:

- **Hydratability.** `core/src/validation.rs` owns `assess_candidate` and
  `hydration_refusal` (schema + containment + no hard integrity finding; a refusal
  carries its reason). Rotation asks `hydration_refusal` and writes the reason into
  the evidence report; load classification splits the same assessment into
  clean/quarantined/failed. The save guard stays structural (schema + containment).
  Terms are defined in `../GLOSSARY.md`.
- **Folder commit.** `core/src/commit.rs` owns tmp → fsync → before-commit hook →
  rename → directory fsync for any target. Save rotates in the hook, restore preserves
  corrupt evidence in the hook, and the lock passes an empty hook. `write_lock_atomic`
  is gone; lock crash boundaries use the shared commit-step names (ADR-005).
- **Load decision.** `store/campaignLoader.ts` owns the single session decision
  (`hydrated | recoverable | safeMode | invalid | failed`) and carries its folder in
  every variant; `store/index.ts` only projects it. `StorageClient.LoadOutcome` remains
  the seam type (ADR-001).
