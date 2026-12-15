# PlotPin ADR-003 — PlayerProjection boundary (INV-5/INV-6)

- Status: Accepted
- Date: 2026-11-29
- Owners: pp-00015 (boundary + lint enforcement), pp-00043 (S9 panel override)
- Frozen sources: Tech Spec v1.1 §3.1, §4.2 (S7/S9), §5.6–§5.7 (INV-5/INV-6), §6 FR-7/FR-8, §8 (F-leak), §13; Architecture & Design Doc §3.1, §5.5–§5.6; Design Handoff Rev. 0.4 (INV-V / D17 / Q19).

## Context

Player Mode is a spoiler-sensitive view (Tech Spec §5.6, release-blocking, same
rank as persistence). The frozen handoff places the boundary in the domain layer
as one function/one filter point — not in the renderer and not in CSS — because
component-level branching and visual hiding leak through exports, screenshots,
clipboard, stale frames, and accidental store reads.

## Decision

Player Mode renders exclusively from
`projectPlayerView(doc): PlayerProjection`
(`src/domain/playerProjection.ts`, pure, memoized by document identity). It
includes only data permitted by Tech Spec §5.6/§5.7: `playerVisible === true`
Pins/Routes, `partyPosition` + visited badges, panel bodies referenced by a
player-visible Pin that are not force-hidden by S9, Event Links whose both
endpoints are included, and maps referenced by included content or party
position. GM-only bodies are structurally absent, not flagged.

**Fail-safe default (S7/S9).** Pin/Route `playerVisible` defaults to hidden when
absent/false (`isPlayerVisible`). Panel visibility uses the S9 tri-state:
absent derives from referencing Pins, `false` force-hides, `true` is a no-op and
never widens visibility. The filter is fail-closed.

**INV-6 ghost exception (declared, GM-only).** Ghost Preview is a typed exception
declared at this boundary (`GhostPreview`, distinct brand, bare `Marker`s):
GM Mode only, 15% opacity, non-interactive, excluded from hit-testing, behind a
global top-bar kill-switch. It is never assignable to `PlayerProjection` and
Player Mode must never receive it.

**Enforcement mechanism (pp-00015).** ESLint rule `plotpin/no-gm-store-read`
(`tools/eslint-rules/no-gm-store-read.js`, wired in `eslint.config.js`) is active
in CI (`npm run lint`) and forbids reads/destructuring of GM slices
`campaign` / `deletionSession` / `undo` in player-named modules
(`src/**/*[Pp]layer*.{ts,tsx}` and `src/**/[Pp]layer/**/*.{ts,tsx}`), including
store whole-state/identity-selector acquisition and store-derived reflective
access. A deliberate violation fails the build (`tests/meta/player-boundary-lint.test.ts`).

## Consequences

- Spoiler leaks are treated as data-loss-class defects and verified by property
  sweep (zero `playerVisible === false` in any projection), type-level INV-6
  guards, lint enforcement, and release-gate tests (`npm run test:leak`).
- Player surfaces can add data only by extending `PlayerProjection`; widening the
  lint rule or reading GM slices is not allowed.
- The projection is memoized and frame-safe because it depends on immutable
  document identity (dispatch replaces the document).

## Alternatives rejected

- **Filter in renderers / component branches.** Rejected: duplicates the rule,
  misses exports/screenshots/clipboard, and regresses under refactors.
- **Hide with CSS (`opacity`/`display`) while keeping data mounted.** Rejected:
  hidden DOM/data is still reachable and leaks through non-visual channels.
- **Trust convention without lint.** Rejected: INV-5 is release-blocking; the
  boundary must fail CI on violation, not rely on review memory.

## Verification

- F-leak adversarial fixtures / seeded cases (nested GM-only panels linked from
  visible Pins, ghost-enabled docs) and property sweep (`tests/domain/playerProjection.test.ts`,
  `tests/fixtures/leakCases.ts`).
- Lint + glob wiring + real-module coverage (`tests/meta/player-boundary-lint.test.ts`).
- Release gate: `npm run test:leak` (see `docs/design/leak-testing.md`, LK1–LK16).

## Amendment — 2026-12-11 (pp-00015)

**Status:** Accepted · **Implementation:** `src/domain/playerProjection.ts` ·
**Release gate:** `npm run test:leak`

This amendment records the concrete boundary that pp-00015 implemented; it supersedes
the sketch above where the two differ.

### Shape

```typescript
interface PlayerProjection {
  readonly pins: readonly PlayerPin[];            // { pin, pinCardReadonly: true }; playerVisible only
  readonly routes: readonly Route[];              // playerVisible only
  readonly panels: readonly Panel[];              // S9 tri-state (see §2)
  readonly journalLinks: readonly JournalLink[];  // both endpoints included only
  readonly maps: readonly CampaignMap[];          // referenced by included content/partyPosition only
  readonly partyPosition: PartyPosition;
}

interface PlayerPin {
  readonly pin: ProjectedMarker;                  // Marker + module-private INV-5 brand
  readonly pinCardReadonly: true;
}

interface GhostPreview {
  // unique-symbol brand; bare Markers — neither the container nor an element is
  // assignable to PlayerProjection
  readonly pins: readonly Marker[];
}
```

### Rules

1. **Pin/Route inclusion** is `playerVisible === true` via `isPlayerVisible()`; absent,
   `false`, or a deleted field hides (S7). The fail-safe is never re-implemented at a
   call site.
2. **Panel inclusion is derived with an S9 override.** A Panel is in the projection iff at
   least one Pin referencing it is player-visible and `(panel.playerVisible === undefined || panel.playerVisible === true)`.
   Absent derives (the union rule: a panel shared by a visible and a hidden Pin is
   included); `false` force-hides even when a visible Pin references it; `true` is a
   no-op and never widens visibility. A projected Pin's `panelIds` are filtered to
   included panels, so a force-hidden panel id never reaches the player boundary. The
   per-panel flag cannot express different visibility for the same panel on different
   Pins; that limitation is accepted for pp-00043 (see the amendment below), and a future
   per-Pin override would be additive, not a change to the `panelIds` shape.
3. **Event Links** are included iff both `fromId` and `toId` are in the projection (Pins,
   Panels, included Maps; Route ids are tolerated if S3 ever admits them as endpoints). A
   link to an unreferenced Map is excluded, fail-closed.
4. **`journalEntryIds`** on projected Pins are filtered to included entity ids
   (Pins, Routes, panels, Maps), fail-closed. The field's referential semantics
   stay deferred to DD-1; until that resolves, an id that is not an included entity is
   dropped rather than passed through. If DD-1 introduces a journal-entry collection,
   extend the projection and LK7 rather than widening the filter silently.
5. **Maps** are filtered to those referenced by an included Pin or Route, or by
   `partyPosition` (current + history). An unreferenced Map is excluded because map names
   can spoil.
6. **Freeze depth.** The projection object, its arrays, each copied Pin, the Pin's
   `panelIds` and `geometry` copies and its filtered `journalEntryIds` are frozen. The
   copies stop a player surface from writing into the live document through a shared
   Pin. Doc-owned Panels, Routes and `partyPosition` are not copied or frozen —
   deep-freezing them would freeze the live store document through shared references.
   Reference sharing is safe only under the immutable-command contract.
7. **Memoisation.** `createPlayerProjectionCache()` (WeakMap keyed by document identity)
   plus `getPlayerProjection(doc)` (module singleton). A dispatch produces a new document
   object, so a new computation follows; the projection is never re-derived per frame and
   needs no manual invalidation. This relies on the dispatch contract that every mutation
   replaces the top-level document; an in-place edit could serve a stale projection in
   the visible→hidden direction. pp-00019 owns the acceptance test for that precondition.
8. **Lint scope is three slices, object-agnostically.** In every module matching
   `src/**/*[Pp]layer*.{ts,tsx}` or `src/**/[Pp]layer/**/*.{ts,tsx}` (basename or
   directory, either case), reads of `campaign`, `deletionSession` and `undo` are errors
   on *any* object, and destructuring those names is an error. Static computed keys are
   constant-folded (`store['campaign']`, `store['cam' + 'paign']`). Dynamic computed
   access/destructuring and reflective calls (`Reflect.get`, `Object.entries`, …) are
   reported when the receiver or argument is store-derived (syntactic taint: whole-state
   bindings, selector parameters, store-hook results), and whole-state acquisition is
   reported (`getState`/`subscribe`/`setState` access on a store object, a store hook
   called with no selector or an identity selector, an object rest pattern over the
   store). Ordinary local code — `route.points[i]`, `Object.values(localMap)`,
   `this.setState(next)` — remains legal. This is deliberately
   stronger than INV-5's literal `store.campaign`: `deletionSession.doc` holds a second
   full GM document, and `undo` already embeds Pins and panels in deletion inverses.
   `store.ui` and `store.status` remain allowed (selection, lookup, active map,
   dirty/saving/recovery carry no campaign content). If a player surface needs new data,
   add it to `PlayerProjection` — never widen the rule. Filename-based scope has a known
   limit: a Player surface named otherwise, or a player module calling a GM selector, is
   not caught; pp-00028's poisoned-store mount test is the decisive runtime guard.
9. **INV-6 typed exception.** `GhostPreview` carries a `unique symbol` container brand
   and bare `Marker`s, while `PlayerPin.pin` is a `ProjectedMarker` carrying a separate
   module-private brand. Neither the container nor one of its elements is assignable to
   the player boundary, tested at type level (container, element and brand-required
   assertions). Runtime containment (15 % opacity, non-interactivity, kill-switch)
   belongs to pp-00029.
10. **Contract text.** Tech Spec §5.6 and §5.7 were amended in the same change to add
    linked maps, the panel union rule, Event Link inclusion and the GM-only slice scope.
    The pp-00015 acceptance criteria were amended to match.

### Verification

[`docs/design/leak-testing.md`](../design/leak-testing.md) is the normative matrix
(LK1–LK16): domain cases plus a 50-document seeded F-leak property sweep, the type-level
ghost guard, the lint rule and its glob wiring, and MT1/MT2 traceability. `npm run test:leak`
is the named release gate consumed by pp-00034. All fixtures are seeded; nothing reads the
wall clock.

### Deferred

- Panel visibility override: [GitHub #71](https://github.com/Brondan23/PlotPin/issues/71).
  **Resolved by pp-00043** (see the amendment below). The projection predicate stayed
  centralised; the change is the panel filter plus the projected `panelIds` filter.
- Render-frame toggle fuzzing (pp-00028), export/screenshot containment (pp-00030), Ghost
  Preview runtime (pp-00029) and P-6 timing (pp-00033) add tests on top of this matrix;
  none may weaken LK1–LK16.

## Amendment — 2026-12-14 (pp-00043)

**Status:** Accepted · **Implementation:** `src/domain/playerProjection.ts` · **Release gate:** `npm run test:leak`

Adds the S9 panel visibility override, closing
[GitHub #71](https://github.com/Brondan23/PlotPin/issues/71). The grammar gains optional
`panels[].playerVisible?: boolean`; no `schemaVersion` bump, no migration, no Rust logic.

PM decisions:

1. **Tri-state:** absent derives from referencing Pins (current union rule), `false`
   force-hides, `true` is a no-op.
2. **Per-panel granularity** for this slice. Per-attachment visibility is deferred; a
   per-panel flag cannot express different visibility for the same panel on different
   Pins. A future per-Pin override must be additive, not a change to `panelIds`' shape.
3. **`true` is accepted as a documented no-op.** A panel can never widen visibility by
   itself.

Projection rules:

- A Panel is included iff at least one referencing Pin is player-visible **and**
  `(panel.playerVisible === undefined || panel.playerVisible === true)`
  (fail-closed: only an absent field or `true` counts).
- A projected Pin's `panelIds` are filtered to included panels, so a force-hidden panel id
  never reaches the player boundary through a visible Pin.
- Event Links whose endpoint is a force-hidden panel are excluded; `journalEntryIds`
  continue to drop it under rule 4's fail-closed filter.
- `true` on a panel referenced only by hidden Pins leaves it hidden — the no-op is tested.
- Included-body cross-references are not redacted: the boundary filters entities, not
  GM-authored prose. A visible panel body that quotes a hidden title is GM responsibility
  (see the known limits in [`../design/leak-testing.md`](../design/leak-testing.md)).

Verification: [leak matrix](../design/leak-testing.md) LK2/LK3/LK6/LK9/LK13, TS schema and
writer round-trip tests, and Rust `sc14` for the embedded grammar (panel tri-state).
