# PlotPin — Technical Specification

**Status:** Ready to implement · v1.1 (updated for Design Handoff freeze: D17 Player View, Q19 Ghost Preview)
**Base documents:** Product Spec Rev. 3 + PM ratifications (D13–D17), Roadmap v1.1, Design Handoff Rev. 0.4 (frozen), Wireframe Iteration 4 (frozen), UX-Copy Spec (frozen, conditional item)
**Owner:** Dev Team PlotPin · **Approver:** Brondan (CEO) / PM
**Scope note:** Defines *how* to build PlotPin. Issue/Milestone slicing follows separately.
**Change history:** the v1.0 → v1.1 change log now lives in `CHANGELOG.md` (dated entries). This document states only the current contract.

---

## 1. Overview

PlotPin is a **local-first, single-user desktop tool for tabletop RPG campaign planning**: pin markers (places, NPCs, plot hooks) onto an interactive map, attach panels with rich text, look up anything in ≤ 3 interactions — and present the table a **Player Mode** that shows only what the GM chose to reveal. No multiplayer, no VTT, no cloud. The Player Mode is a *presentation state of the same local app* (D17), not a networked client.

**Product identity**

| Field | Value |
|---|---|
| Name | PlotPin (internal-only; OQ1 brand check pending, non-blocking) |
| Claim (EN) | "Your campaign, pinned." |
| Primary user | The GM (single user), offline, private data |

**Hard rule from the product spec:** **Data loss = zero. Atomic persistence from day 1.** Second hard rule, same rank: **A spoiler leak in Player Mode is a data-loss-class damage event** and is guarded by release-blocking invariants (INV-5/INV-6), not good intentions.

### Terminology contract (binding, from UX-Copy Spec)

- UI surfaces, docs, and UX copy say **Pin**, **Map**, **Campaign**, **Event**.
- The word **"Marker" survives only in code** (types, internals). No user-facing string may contain it.
- The `journalLinks` concept is UI-labeled **"Event Links"** pending DD-1 resolution; keep UI strings in the i18n catalog so a DD-1 flip costs strings, not structure.

---

## 2. Tech Stack

| Layer | Choice | Rationale |
|---|---|---|
| UI framework | React 18 + TypeScript (strict mode) | Team competency, ecosystem, typed schema contracts |
| Map rendering | Leaflet with `CRS.Simple` (pixel coordinates) | Proven pan/zoom; pixel space suffices for fantasy maps (OQ6 Step 1 default = **no georeferencing**, Non-Goal 6) |
| App shell (Stage 1 target) | Tauri 2 | Local-first, small binary, native FS access for atomic writes; browser prototype allowed in Stage 0 only |
| State | Zustand (or equivalent minimal store) | One directional flow: Store → View; stores hold only serializable domain state |
| Persistence | Plain files on disk (JSON + assets), **no database** | Transparent, portable, diffable, user-ownable |
| Testing | Vitest (unit), Playwright (E2E), property tests for persistence and leak invariants | Null-data-loss *and* null-leak verification are automated |

**Constraints**

- Domain logic is UI-framework-agnostic where practical (pure TS modules under `src/domain/`).
- No runtime network calls. No telemetry. No analytics. Zero-network is CI-enforced (lint fails on any `fetch`/socket import).
- Node/TS toolchain versions pinned (`.nvmrc`, `package.json` engines).

---

## 3. Architecture

### 3.1 Module map

```
┌─────────────────────────────────────────────┐
│                  UI (React)                 │
│  MapViewport │ PinEditor │ PanelView │      │
│  LookupBar   │ EventLinkDialog │           │
│  ViewModeToggle (C15)                       │
└──────────────┬──────────────────────────────┘
               │ actions / selectors
┌──────────────┴──────────────────────────────┐
│              Store (Zustand)                │
│  campaign state, mode (gm|player),          │
│  PlayerProjection (memoized), dirty, error  │
└───────┬───────────────────────┬─────────────┘
        │ commands              │ reads
┌───────┴────────┐   ┌──────────┴─────────────┐
│ Storage Seam   │   │  Viewport Seam         │
│ (persistence,  │   │  (raster source,       │
│ atomic writes, │   │  coord transforms,     │
│ recovery)      │   │  Route/Party overlays) │
└────────────────┘   └────────────────────────┘
```

Two seams only. The **Player Mode boundary lives in the domain layer** (§5.6): one function, one filter point — not the renderer, not CSS (this placement is normative per the frozen design handoff).

**Georef ruling (OQ6):** No georeferencing in v1; pixel coordinates everywhere. If ever reversed, georef enters as an optional sidecar field; any transform must **never live in the render path** (T1–T4).

### 3.2 Directory layout (Stage 1 skeleton)

```
plotpin/
├─ src/
│  ├─ domain/            # types, schema, validation, commands, playerProjection.ts
│  ├─ storage/           # Storage Seam: TS client over Rust core
│  ├─ viewport/          # Viewport Seam: raster source, coord mapping, overlays
│  ├─ ui/                # React components (incl. ViewModeToggle, GhostLayer)
│  ├─ store/             # Zustand stores
│  └─ main.tsx / main.rs (Tauri entry)
├─ schemas/              # campaign.schema.v1.json (normative grammar)
├─ tests/
│  ├─ fixtures/          # F0–F4 + F-crash + F-leak (see §8)
│  └─ e2e/
└─ docs/
```

---

## 4. Data Model & File Format

### 4.1 Campaign folder layout

Unchanged from v1.0:

```
MyCampaign/
├─ campaign.json      # single source of truth (schemaVersion: 1)
├─ campaign.json.bak  # last-known-good copy (rotating, see §5.4)
├─ maps/<map-id>/image.png|jpg|webp
└─ assets/            # panel images/attachments (optional)
```

### 4.2 `campaign.json` v1 (frozen schema, extended for D17)

Top level: `meta`, `maps` (**array**, D13), `markers`, `panels`, `journalLinks`, **`routes`**, **`partyPosition`**.

```jsonc
{
  "schemaVersion": 1,
  "meta": { "id": "uuid", "name": "…", "createdAt": "…", "updatedAt": "…", "appVersion": "0.1.0" },
  "maps": [
    {
      "id": "uuid", "name": "Barovia Overview",
      "imagePath": "maps/<map-id>/image.png",
      "imageWidth": 8000, "imageHeight": 6000,
      "initialView": { "x": 4000, "y": 3000, "zoom": 0.5 }
    }
  ],
  "markers": [
    {
      "id": "uuid",
      "mapId": "uuid",
      "name": "Village of Barovia",
      "category": "location",           // location | npc | quest | note
      "geometry": { "type": "point", "x": 1234, "y": 567 },
      "playerVisible": false,           // NEW (D17). Default false = GM-only. Fail-safe: an unset field hides, never leaks.
      "visitedAt": null,                // NEW. ISO timestamp when the party reached this pin (Player Mode "Visited on…" badge); null = not visited
      "panelIds": ["uuid"],
      "journalEntryIds": ["uuid"],
      "createdAt": "…", "updatedAt": "…"
    }
  ],
  "panels": [
    { "id": "uuid", "title": "…", "bodyMarkdown": "…", "assetPaths": ["…"],
      "playerVisible": false,           // NEW (S9). Optional tri-state: absent = derive from Pins (union rule), false = force hidden, true = no-op. No default; absent stays absent.
      "createdAt": "…", "updatedAt": "…" }
  ],
  "journalLinks": [                     // see DD-1: candidate for derived projection
    { "id": "uuid", "fromId": "uuid", "toId": "uuid", "label": "foreshadows" }
  ],
  "routes": [                           // NEW (D17): planned journeys, rendered in Player Mode
    { "id": "uuid", "mapId": "uuid", "name": "Road to Vallaki", "points": [{ "x": 0, "y": 0 }],
      "playerVisible": false, "createdAt": "…", "updatedAt": "…" }
  ],
  "partyPosition": {                    // NEW (D17): where the party currently stands + trail
    "mapId": "uuid", "x": 0, "y": 0,
    "history": [{ "mapId": "uuid", "x": 0, "y": 0, "at": "2026-11-12T20:00:00Z" }]
  }
}
```

Schema rules (binding):

- **S1** `schemaVersion` from day 1; unknown future major versions rejected with a clear message; minor versions forward-compatible to read.
- **S2** All `id`s UUID v4, client-generated, immutable.
- **S3** Referential integrity checked at load; orphans quarantined into `campaign.recovery-report.md`, never silently dropped.
- **S4** `geometry` is a flat discriminated union (`point` in v1; polygon/line additive later).
- **S5** `maps` is an **array** (D13).
- **S6** JSON Schema (`schemas/campaign.schema.v1.json`) is the normative grammar; validation on load **and** write.
- **S7** *(new)* `playerVisible` defaults to `false` on every pin and route. Any code path that materializes a default of `true` is a defect. Deletion of the field reads as `false`.
- **S8** *(new)* The Freeze-Review caveat stands: the D17 additions above integrate the ratified decisions (Option B, D17, party/route from the domain model) — final word-for-word mechanics check against the dev schema draft remains part of the freeze protocol, exactly as agreed.
- **S9** *(new, pp-00043)* `panels[].playerVisible` is an optional override with **no default**: absent derives from referencing Pins (a panel is included iff at least one referencing Pin is player-visible); `false` forces the panel hidden even when a referencing Pin is player-visible; `true` is a no-op and never widens visibility by itself. The projection applies this rule at the single boundary; renderers never branch on the flag. Additive under S1 — `schemaVersion` stays 1 and no migration is required.

### 4.3 Load pipeline

`read → parse → validate → integrity check (S3) → hydrate store`. Outcomes: clean load, recovery load (from `.bak` with diff summary), or hard stop with readable error. Never partial state flagged as loaded.

### 4.4 Panel body

CommonMark subset (headings, emphasis, lists, links, code, blockquotes, images from `assetPaths`), no arbitrary HTML, sanitized deterministic rendering. In Player Mode, **panel bodies render only from the PlayerProjection** (§5.6) — a GM-only panel never reaches the render tree, not merely hidden.

---

## 5. Persistence & Leak Contract

### 5.1 Atomic write procedure

Unchanged and normative:

1. Serialize full state → `campaign.json.tmp` (same directory).
2. `fsync` tmp file.
3. Rename tmp → `campaign.json` (atomic, same volume; cross-volume moves forbidden).
4. Rotate previous live file into `.bak` slot (§5.4).
5. `fsync` directory (POSIX; Windows relies on rename atomicity + `.bak`).

Triggers: explicit save, 2 s idle autosave debounce, app close. Invalid state never reaches the writer.

### 5.2 Recovery semantics

Unchanged: `.bak` attempted on live failure; Recovery Mode with loss summary; Safe Mode (read-only repair view) if both fail; the app never boots an empty campaign over existing files.

### 5.3 Persistence invariants (test-mandatory)

- **INV-1** Crash at any instruction during save leaves old *or* new complete valid file (crash-injection property tests).
- **INV-2** Saving invalid state is impossible.
- **INV-3** Recovery never drops data silently (quarantine + report).
- **INV-4** Pin/panel deletion soft in session (undoable), hard only after confirmation + successful save.

### 5.4 Backup rotation (D15)

Single-slot `.bak` holding the newest file *proven hydratable* (schema + containment + no hard integrity finding; quarantine-class findings may remain and are repaired on load — see `GLOSSARY.md`); rotation metadata in `campaign.json.bak.meta`; corrupted live files preserved as `campaign.json.corrupt-<ts>` — evidence is never deleted.

### 5.5 Concurrency

The lock file (`campaign.lock`) is under single-writer ownership. It is stale when
`now − lastHeartbeat > 24 h`, evaluated via a dual-clock strategy:

- **Same process:** a monotonic `Instant` stored in-memory (not serialized) measures
  elapsed time; `Instant` pauses during system sleep, so suspend/resume does not
  inflate elapsed time. This is the effective "host matches AND PID is dead" check
  for the owning process.
- **Cross-process:** falls back to wall-clock age since `lastHeartbeat` exceeds 24 h.

A lock that is stale (age > 24 h) offers a takeover prompt in the in-app modal;
the prompt is never shown automatically. A second instance opens the campaign
read-only; a live lock is not an error. A stale lock offers a takeover prompt
(never automatic), and the lock is removed only on clean close if its token still
matches. The heartbeat interval is 60 s; a missed heartbeat beyond 24 h marks the
lock stale for the next opener. The `LockRecord.heartbeat_instant` field is
`#[serde(skip, default)]` — not serialized, it is only used by the same-process
staleness check.

**Trade-off:** the explicit `(host matches AND PID is dead)` check from the spec
is not separately implemented as a cross-process OS signal; the 24 h wall-clock
timeout serves as the practical fallback. This is a documented design decision.

### 5.6 Spoiler-leak invariants (NEW — release-blocking, rank equal to persistence)

> Corresponds to **INV-V** in the frozen Design Handoff. Renumbered here to fit the invariant register.

- **INV-5 (single boundary):** Player Mode renders exclusively from `projectPlayerView(doc: CampaignDoc): PlayerProjection` — a pure function in `src/domain/playerProjection.ts`. It includes only: pins with `playerVisible === true`, routes with `playerVisible === true`, `partyPosition`, visited badges (`visitedAt`), panel bodies of player-visible pins (a panel is included iff at least one Pin referencing it is player-visible and the panel is not force-hidden via `panels[].playerVisible === false`; absent derives, `true` is a no-op — S9), Event Links whose two endpoints are both included, and the maps referenced by those included pins, routes, or the party position (current + history). A map with no included content is excluded — map names can spoil. No UI component in Player Mode may read `store.campaign` — or the `deletionSession` / `undo` slices, which also carry the GM document or entities embedded in inverses — directly; lint-enforced. Filtering happens at this one point — never in the renderer, never via CSS opacity/display, never by component branching on the flag. *(Amended 2026-12-11, pp-00015: linked maps and the GM-only slice scope added; amended 2026-12-14, pp-00043: S9 panel visibility override and projected `panelIds` filtering added; see the ADR-003 amendments.)*
- **INV-6 (ghost containment):** The Ghost Preview (FR-8) is a *declared exception* to INV-5, existing only in GM Mode, wired to its global kill-switch. Its exception status must be documented at the projection boundary itself (code comment + type distinction), because an undocumented exception is a bug waiting for an owner.
- **Verification (all release-blocking, not bug-triage):**
  1. Property test: for randomized campaign docs, `PlayerProjection` contains zero entities with `playerVisible === false` (including nested panel bodies, journal-link targets, and unreferenced maps).
  2. CI **rapid-toggle fuzzing**: hammering the GM↔Player toggle must never surface a GM-only frame (assertion via projection snapshots per rendered frame).
  3. Export/share paths (screenshot function, image export, any clipboard payload) must operate on `PlayerProjection` when Player Mode is active — GM-only pins and ghost previews must never reach them. Test class: same severity as INV-1.
  4. The UX copy string "Nothing was lost" stays frozen-conditional: it may ship only once the `.bak` invariant tests (INV-1..3) are green — coupling truth claims to proof, per UX-Copy Spec.

### 5.7 PlayerProjection shape

```typescript
interface PlayerProjection {
  pins: Array<{ pin: Marker; pinCardReadonly: true }>;   // playerVisible only
  routes: Route[];                                       // playerVisible only
  panels: Panel[];                                       // referenced by a visible Pin and not force-hidden (S9 tri-state)
  journalLinks: JournalLink[];                           // both endpoints included only
  maps: CampaignMap[];                                   // referenced by included content/partyPosition only
  partyPosition: PartyPosition;
  // GM-only panel bodies are structurally absent — not flagged, absent.
}
```

Panel inclusion is derived with an S9 tri-state override: absent derives from referencing
Pins, `false` force-hides, `true` is a no-op. A projected Pin's `panelIds` are filtered to
included panels, so a force-hidden panel id never reaches the player boundary. Maps are
filtered to those referenced by an included Pin or Route, or by `partyPosition` (current +
history); an unreferenced map is excluded. `journalEntryIds` on a projected Pin are filtered
to included entity ids (Pins, Routes, panels, Maps), fail-closed. Their referential semantics
remain open under DD-1; until it resolves, an id that is not an included entity is dropped
rather than passed through, and if DD-1 defines a journal-entry collection the projection
and its leak case (LK7) must be extended together. Computed once per mode entry and per `dispatch` delta; memoized by document
identity; never re-derived per frame (frame-path discipline, §6 of the design doc).

---

## 6. Functional Requirements

### FR-1 Map Display (MapViewport)

As v1.0: single raster, pan/zoom 0.1×–4×, `CRS.Simple`, nothing but Leaflet transforms in the frame path, raster behind the Viewport Seam. Additions:

- In Player Mode the viewport renders **Route Overlay (C16)** as a polished gold line with dark casing, **Party Position Marker (C17)**, and visited-pin ✓ badges — all sourced from the projection.
- Mode switches re-project, never re-load the map.

### FR-2 Pin Management

As v1.0 (create via double-click, move with 8 px snap, edit, confirm-gated delete, canvas rendering). Additions:

- Every pin editing affordance includes the **visibility toggle** (`playerVisible`), surfaced as the reserved *outline* icon for GM-only pins in GM Mode (Option B, ratified). The outline is a *reserved* GM-Mode meaning (hidden-from-players), never decorative; tooltip and pin card echo the visibility state redundantly. *(Amended 2026-12-26: the frozen colour-coded round Pin glyph is superseded — a Pin is its type's icon, flag for Location, figure for NPC, exclamation mark for Quest and keyhole for Secret, drawn in one ink/parchment palette so shape, not colour, identifies the type; GM-only pins draw the same icon outlined and larger. The wireframe's colour-coded circles remain historical evidence.)*
- **Pin-Overlap rendering rule remains normatively open** (Iteration 5 backlog) — implement the interim rule "offset + expand on hover" behind a constant so the frozen behavior can swap without redesign.

### FR-3 Panels — unchanged.

### FR-4 Lookup (G2) — unchanged; ≤ 3 interactions verified in E2E.

### FR-5 Event Links (Journal Links) — unchanged; UI-labeled "Event Links" per terminology contract; DD-1 open.

### FR-6 Campaign Lifecycle — unchanged.

### FR-7 Player Mode (NEW — D17)

- **C15 View Mode Toggle:** Segmented Control in the top bar (decision record; label/switch alternatives rejected, documented). The active mode must be **permanently visible** — a GM must always know which view is on screen. Keyboard shortcuts GM/Player are reserved but **not assigned yet** (open question, see §10).
- Player Mode is read-only: pan/zoom, pin selection, read-only Pin Card (C18). All mutating commands are unreachable — enforced by the projection boundary (§5.6), not by disabling buttons.
- Rapid toggling must be safe (INV-5 fuzzing) and fast: mode-entry projection computation ≤ 150 ms on F2 (advisory budget).
- Undo stacks are per-mode (`undoSlice` holds the GM command stack; Player Mode performs no commands, hence no undo).

### FR-8 Ghost Preview (NEW — Q19, accepted with mandatory equipment)

- In GM Mode, GM-only pins may be rendered as ghost previews at 15 % opacity, non-interactive (not clickable, excluded from hit-testing), so the GM sees what the players *won't*.
- **Mandatory equipment (all three, release-blocking):**
  1. **Global kill-switch**, in the same top-bar zone as the View Mode Toggle — one action, immediate, no dialog.
  2. **Declared INV-6 exception** at the projection boundary (typed distinction, not a comment-only promise).
  3. **Leak test:** Ghost ON must never reach Player Mode, export, screenshot, or any sharing context (same hardness class as INV-5, test item in §8/F-leak).

---

## 7. Performance Requirements (Goal G4)

| ID | Requirement | Verification |
|---|---|---|
| P-1 | p95 input-to-frame < 100 ms for pan, zoom, pin interactions at ≥ 8000×6000 px | Stage 0 spike, then CI regression |
| P-2 | G4 operational = p95 input-to-frame **per interaction class** (pan/zoom/add/drag) | Frozen measurement plan |
| P-3 | Fixtures: **F2 gate**, F3/F4 advisory | Deterministic generator |
| P-4 | Thermal-drift clause (warm-up, interleaved runs) | Harness README |
| P-5 | Cold start ≤ 3 s on F2 | Startup timing |
| P-6 | *(new)* Mode toggle + projection build ≤ 150 ms on F2 | CI timing (advisory) |
| P-7 | *(new)* Ghost layer must not degrade P-1 when enabled | Same harness, ghost on |

**Red path (§7 of product spec, binding):** unchanged — G4 failure at Day 4 ⇒ Kill or one time-boxed 2-day Tiling pivot; second red kills.

**Tiling (R1.4):** unchanged — inside Stage 1, behind the Viewport Seam, never before.

---

## 8. Test Fixtures

| Fixture | Purpose | Contents |
|---|---|---|
| F0 | Smoke | Tiny map, 5 pins, 3 panels, 2 links, mixed `playerVisible` |
| F1 | Referential stress | Orphans, unknown fields, missing `playerVisible` (→ reads false per S7) |
| F2 | **Perf gate** | 8000×6000, 500+ pins, 300+ panels, dense links, mixed visibility + 3 routes |
| F3 / F4 | Advisory perf | Mid-size / extreme single-image profiles |
| F-crash | Persistence tests | Truncated/zero-byte/schema-invalid, tmp leftover, stale lock |
| **F-leak** *(new)* | INV-5/6 tests | Adversarial visibility mixes: nested GM-only panels linked from visible pins, border cases of derived projections; Ghost Preview containment is guarded at the runtime/type/lint boundary |

*Amended 2026-12-15 (pp-00016): Ghost Preview is a runtime-only GM layer, not a Campaign schema field (FR-8). F-leak supplies the adversarial visibility corpus; the typed `GhostPreview`/`PlayerProjection` boundary (LK11) and lint guards (LK12) cover ghost-enabled runtime containment, with UI/render/export tests owned by pp-00028–pp-00030.*

---

## 9. Error Handling & UX

Unchanged from v1.0 (actionable errors, honest dirty state, typed-confirmation quit, centralized strings DE+EN), plus:

- Player Mode inherits the Recovery/Save UX but never shows GM-only hints; its strings come from the frozen UX-Copy Player-View set.
- The kill-switch and toggle follow the frozen layout contract (Screens 1–9); screens Map-Switcher-Open-State, Pin-Overlap, Export, Truncation are frozen-contract backlog (Iteration 5) — token freeze freezes appearance, **not behavior**; the overlap rule stays normatively open.

---

## 10. Stage 0 Deliverables (Spike Window, 1.–5. Dec 2026)

**Status: closed.** The Stage 0 window ended 2026-12-05 and its four exit artifacts
(G4 report, persistence design spec, frozen schema v1, OQ6 decision) are recorded in
`CHANGELOG.md` and `docs/spike/G4-REPORT.md`. This section is retained as an anchor
for numbering; it carries no forward-looking requirements.

---

## 11. Stage 1 Scope Contract

Everything from v1.0 (Tauri shell, Storage Seam with INV-1..4 automated, Viewport Seam, pins, panels, lookup, event links, multi-map from day one, tiling inside Stage 1, M4b groundwork) **plus, per D17, in priority order after the GM core flow:**

- FR-7 Player Mode: C15 Toggle (segmented control), C16 Route Overlay, C17 Party Position Marker, C18 read-only Player Pin Card.
- `playerProjection.ts` with lint-enforced boundary + INV-5 property/fuzz/release tests.
- FR-8 Ghost Preview incl. kill-switch, typed INV-6 exception, F-leak tests.
- Schema S7/S8 (`playerVisible` fail-safe default, routes, `partyPosition`).

**Explicit non-goals (updated):** multiplayer/networked sessions, VTT features, cloud sync, **remote or multi-device player views** (local Player Mode is in scope), georeferencing (unless OQ6 reverses), plugins, mobile.

---

## 12. Open Questions

| ID | Question | Status |
|---|---|---|
| OQ1 | Brand/public-release clearance | Open; blocks release only |
| OQ4 | Packaging/distribution details | Open; blocks release only |
| OQ6 | Georeferencing need | Step 1 decided at Stage 0 kickoff (default: no) — recorded in `docs/ADRs/ADR-004-no-georeferencing-in-v1.md` |
| **DD-1** | `journalLinks` derived projection vs author-editable | Open; recommended: derived; affects freeze wording |
| **DD-2** | Default locale for internal milestone (DE/EN) | Open; early Stage 1 |
| **DD-5** | *(new)* GM/Player keyboard shortcuts (G/P proposed, from design open question 18) | Open; assign before alpha |
| **DD-6** | *(new)* Route-recording interaction in GM Mode (how routes get created/edited) | Open; Iteration 5 input |
| **DD-7** | *(new)* Pin-overlap rendering rule (normatively open per freeze review) | Open; interim rule §FR-2 |
| **FLAG** | Roadmap dating discrepancy: PM's reset message cites "Stage 1 from 7 December / usable 22 Feb 2027" while the dashboard cites usable 07 Mar 2027; "7 December" collides with Stage 0 ending 5 December | Needs PM confirmation of Roadmap v1.1/v1.2 dating before Stage 1 scheduling locks |

---

## 13. Definition of Done (engineering-wide)

- TypeScript strict, zero `any` in domain/storage/viewport.
- Persistence invariants INV-1..4 **and** leak invariants INV-5..6 covered by automated tests (property, integration, E2E; leak tests release-blocking).
- JSON Schema validation on load and write; S7 fail-safe default verified.
- E2E: onboarding ≤ 15 min (G1), lookup ≤ 3 interactions (G2), recovery drill, quit-with-unsaved guard, **mode-toggle fuzz drill**, ghost-containment drill.
- Perf budgets P-1..P-7 monitored in CI on F2.
- Terminology contract holds: no user-facing "marker".
- Docs: README quickstart, ADRs for both seams, plus an ADR for the PlayerProjection boundary.

---

*End of technical specification v1.1 — base for issue breakdown.*
