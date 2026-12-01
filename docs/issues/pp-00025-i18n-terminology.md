[pp-00025] Wire i18n catalog and enforce the terminology contract

## Description

Milestone M2. Implements the strings and terminology layer per Technical Specification v1.1 §1 (terminology contract) and §9:

- Centralized i18n catalog, shipping **German + English** in v1; all user-facing strings live there, no inline literals.
- Terminology contract enforced: UI surfaces say **Pin, Map, Campaign, Event**; the word "marker" survives only in code (types, internals). No user-facing string may contain it.
- Event links: UI-labeled **"Event Links"** pending DD-1 resolution (kept in catalog so a DD-1 flip costs strings, not structure).
- Player-Mode strings reserved slots (from the frozen UX-Copy Player-View set) — content lands with [pp-00030]; the catalog structure must exist now so M3 adds strings, not plumbing.
- Copy freeze discipline: frozen UX-Copy strings are adopted verbatim; changes require a copy-review note, not silent edits.
- The "Nothing was lost" recovery string ships **conditionally**: it may be present in the catalog only when the `.bak` invariant tests (INV-1..3) are green — the truth claim is coupled to proof per the frozen copy spec (enforced in the catalog build or CI check).

Epic: i18n. Depends on [pp-00010]; feeds every UI issue.

*Source: Technical Specification v1.1 §1 (terminology), §9; UX-Copy Spec (frozen); Breakdown PP-029.*

## Acceptance Criteria

- [ ] i18n catalog (DE/EN) exists with type-safe key access; no hardcoded user-facing literals remain (lint/grep gate, excluding tests).
- [ ] A CI grep-gate fails any PR introducing "marker" in a user-facing string source (catalog keys/values), enforcing the terminology contract.
- [ ] "Nothing was lost" presence is coupled to the INV-1..3 test status (automated check documented; gate active).
- [ ] Reserved Player-Mode string slots exist and are documented as the frozen Player-View copy set.
- [ ] Both locales complete for all shipped surfaces at M2 close (missing key = build failure).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §1, §9; Breakdown PP-029.*
