[pp-00023] Build first-run funnel: campaign creation and first map import

## Description

Milestone M2. Implements the G1 onboarding funnel per Technical Specification v1.1 §6 (FR-6) and §13: a GM must get from cold app to first pinned map in **under 15 minutes without documentation** — verified as an E2E acceptance criterion, not a hope.

Scope:
- First-run screen per the frozen wireframe contract (Screen 1): create campaign → folder picker → campaign initialized with empty document.
- First map import: file picker accepts PNG/JPG/WebP, copies the image into `maps/<map-id>/`, creates the `maps[]` entry (D13 array), computes `imageWidth/imageHeight`, sets `initialView`.
- Empty-campaign state (frozen wireframe Screen 2): the G1/G2 funnel empty state with guided next-step cues (import a map, place your first pin, open lookup).
- Campaign lifecycle basics in this issue: new campaign, open campaign, close. Rename/duplicate deferred to [pp-00024].

The funnel must not presume the campaign folder exists; all filesystem contact goes through the Storage Seam.

Epic: foundation/onboarding. Depends on [pp-00010], [pp-00012].

*Source: Technical Specification v1.1 §6 (FR-6), §13 (G1 E2E); Breakdown PP-027.*

## Acceptance Criteria

- [ ] First-run screen guides to a created campaign (folder picker, sane defaults, schemaVersion 1 written).
- [ ] First map import accepts PNG/JPG/WebP, copies into `maps/<map-id>/`, records dimensions and initial view; the map renders in the viewport without further steps.
- [ ] Empty-campaign state presents the guided funnel per the frozen wireframe; no dead ends, no unexplained blank screens.
- [ ] The G1 acceptance E2E runs: from app start to a campaign with an imported map and one placed pin in under 15 minutes (scripted proxy: all required actions executable without reading docs; timer assertion against a generous threshold with the scripted path documented).
- [ ] Closing/reopening the campaign loads it fully from disk (round-trip proof through the atomic pipeline).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] G1 E2E test lands in the release-gate suite ([pp-00034]).
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §6, §13; Breakdown PP-027.*
