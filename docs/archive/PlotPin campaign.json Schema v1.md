# PlotPin — `campaign.json` Schema v1 (Draft for OQ3) — **ARCHIVED**

> **⛔ ARCHIVED — DO NOT USE AS A CONTRACT.** This was an early OQ3 draft that was
> superseded by the ratified schema before Stage 0 exit. It uses field names and an
> ID scheme that disagree with the frozen contract (e.g. `schema_version` vs
> `schemaVersion`, **UUIDv7** vs UUID v4, `title`/`status`/`color` vs `name`/`category`,
> and it has no Player Mode fields).
>
> **Normative sources:**
> - `schemas/campaign.schema.v1.json` — the grammar.
> - Technical Specification §4.2 — the field contract (wins on any conflict).
>
> Retained for historical context only (the still-useful design principles in §1 and
> versioning rules in §9 were folded into the frozen contract). Not auto-loaded.

**Status:** Draft for PM review — closes Open Question OQ3 (superseded)
**Author:** Dev Team
**Date:** 2026-11-28
**Scope:** Stage 0 exit blocker. Defines the on-disk persistence format for a campaign folder. Intentionally minimal; extension points are marked.

---

## 1. Design Principles

1. **Single source of truth: the folder.** A campaign is a directory. `campaign.json` is the index/manifest, not the database. Everything that can be a plain file (map images, note text) stays a plain file. This preserves the "campaign = folder" product decision (D-series) and keeps the tool usable even if `campaign.json` were lost.
2. **Human-readable, hand-editable.** The file must survive being opened, edited, and broken by the user. Unknown fields are preserved, not rejected.
3. **Positions in source-image pixels.** Marker geometry is stored in the coordinate space of the original map image, not in screen coordinates or geographic coordinates. Screen transforms are view state (session), georeferencing is derived data — neither belongs in the marker record.
4. **IDs are UUIDv7.** Time-sortable, generated client-side, stable across renames and re-imports. Names and titles are *never* identifiers.
5. **One schema-version field, enforced from day 1.** Every read validates `schema_version` and refuses silently-compatible assumptions.

---

## 2. Campaign Folder Layout (reference)

```
my-campaign/
├── campaign.json          # this manifest
├── maps/
│   ├── faerun-overview.png
│   └── faerun-overview.georef.json   # optional georeference sidecar
├── panels/                # plain markdown, one file per panel
│   ├── cYaw1yuo-bandit-ambush.md
│   └── mdKe2wtI-barkeep-loras.md
└── .trash/                # atomic-delete staging (see §6)
```

Notes:
- Panel *text* lives in the `panels/` markdown files (portable, any editor). `campaign.json` stores only metadata and links.
- `.trash/` is internal; users should never be taught to touch it.

---

## 3. Top-Level Structure

```json
{
  "schema_version": 1,
  "meta": { /* §4 */ },
  "maps": [ /* §5, array to allow multi-map campaigns later */ ],
  "markers": [ /* §6 */ ],
  "panels": [ /* §7 */ ]
}
```

Why `maps` is an array in v1 even though Stage 1 supports a single map: introducing a second map in v2 otherwise forces a migration from object → array, touching every marker. One breaking change saved is worth one day of extra shape now.

---

## 4. `meta`

```json
{
  "name": "Curse of Strahd — Reloaded",
  "created_at": "2026-11-28T19:04:11Z",
  "modified_at": "2026-11-28T21:32:40Z",
  "generator": { "app": "plotpin", "version": "0.1.0" },
  "export": { "include_private": false }
}
```

- Timestamps are UTC ISO-8601. All writes update `modified_at`.
- `generator.version` lets us detect "written by an older app" without guessing from missing fields.

---

## 5. `maps[]`

```json
{
  "id": "018f6a2e-...",
  "title": "Faerûn Overview",
  "image_path": "maps/faerun-overview.png",
  "georef_path": "maps/faerun-overview.georef.json",
  "width_px": 8000,
  "height_px": 6000,
  "default_zoom": 0.75
}
```

- `georef_path` is optional (`null` allowed). A map without georef is fully usable; georef only enables geo-coordinate lookups later.
- `width_px`/`height_px` are cached from the image at import time. If they disagree with the actual file at load, we treat the cache as stale (see mismatch policy §8) — this is our cheap integrity check.

---

## 6. `markers[]`

```json
{
  "id": "018f6b41-...",
  "map_id": "018f6a2e-...",
  "type": "point",
  "geometry": { "x": 3312, "y": 2890 },
  "title": "Bandit Ambush Site",
  "status": "active",
  "color": "amber",
  "panel_ids": ["cYaw1yuo"],
  "created_at": "2026-11-28T19:10:02Z",
  "modified_at": "2026-11-28T21:30:15Z"
}
```

`type` discriminator (v1 ships `point`; area/path reserved):

| type | geometry |
|---|---|
| `point` | `{ "x": int, "y": int }` |
| `area` (reserved) | `{ "polygon": [[x,y], ...] }` |
| `path` (reserved) | `{ "points": [[x,y], ...] }` |

- `status`: `active | resolved | hidden` — the "check things off during prep" workflow. Extensible enum; unknown values render as active with a warning.
- `color` is from a fixed palette (token names), not free hex — keeps exports consistent and avoids theming bugs.
- `panel_ids` may be empty. Orphaned references (marker → deleted panel) are tolerated at read time and repaired on next write; this is deliberate leniency, logged to the app log, never surfaced as an error dialog.
- Markers are a **flat list, not a tree**. Hierarchy (regions, sub-levels) is explicitly deferred; if it ever comes, it comes as a `parent_id` field, not nesting.

---

## 7. `panels[]`

```json
{
  "id": "cYaw1yuo",
  "title": "Bandit Ambush — Setup & Statblocks",
  "file_path": "panels/cYaw1yuo-bandit-ambush.md",
  "created_at": "2026-11-28T19:11:40Z",
  "modified_at": "2026-11-28T21:29:58Z"
}
```

- v1 uses short opaque IDs for filenames (readable-ish, filesystem-safe, shorter than UUIDs in links). If the team prefers UUID filenames for uniformity, change is trivial now and expensive later — **decision requested from PM.**
- The body content is *never* duplicated in `campaign.json`.

---

## 8. Integrity & Atomic Write Contract (implements G3 conceptually)

This section is the design commitment (not a spike measurement):

- **Write algorithm:** serialize to temp file in same directory → fsync → atomic rename → fsync directory. On any failure, original file is untouched. Single-writer lock via OS file lock; concurrent second app instance opens read-only.
- **Repair semantics:** `campaign.json` is regenerated from folder contents when unreadable/corrupt (panels rescanned from `panels/`, maps from `maps/`, markers rebuilt from the last-good temp/backup). Data loss tolerance for *marker state* is therefore bounded by backup frequency, not zero — **PM decision requested:** acceptable to define G3 as "zero loss for committed changes, last-good-state recovery for corrupt manifest," or must we add rotation backups (`campaign.json.bak`)? We recommend adding `.bak` rotation; cost ≈ zero.
- **Stale-cache policy:** mismatches between `campaign.json` and the folder (renamed file, swapped image) surface one actionable repair prompt, never silent divergence.

---

## 9. Versioning & Forward Compatibility Rules

1. Readers must accept unknown top-level and per-object fields (preserve them on rewrite — no user data laundering).
2. `schema_version` monotonically increases only on breaking changes; additive changes stay at 1.
3. Migration path: v(N) files are upgraded in-memory to v(N+1) on load; on next save the new version is written. A one-step undo ("downgrade to previous version") is out of scope for v1 and noted here so nobody quietly promises it.

---

## 10. Open Items for PM

| # | Item | Recommendation |
|---|---|---|
| 1 | Panel ID scheme (short-ID filenames vs UUID filenames) | Short IDs; more readable links |
| 2 | G3 wording: add `campaign.json.bak` rotation? | Yes — near-zero cost, halves worst-case loss |
| 3 | Confirm multi-map array shape now vs. migration later | Array now |
