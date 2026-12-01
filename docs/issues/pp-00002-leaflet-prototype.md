[pp-00002] Build disposable Leaflet CRS.Simple measurement prototype

## Description

Stage 0 spike. A minimal map prototype whose sole purpose is to be the measurement target for G4 (Goal: p95 input-to-frame < 100 ms at >= 8000x6000 px). This is explicitly a **disposable measurement attraction** — it must not grow production responsibilities, and nothing from it graduates into Stage 1 code except the numbers it produces.

Contents:
- Leaflet map on a full-raster image source (no tiling) in `CRS.Simple` pixel coordinates.
- Dummy markers in F2 density to exercise the marker-add/drag interaction classes.
- Instrumentation hooks aligned with the harness from [pp-00002]'s sibling [pp-00001].

This prototype deliberately defers production architecture decisions: no schema, no persistence, no seams — just enough surface to measure pan/zoom/marker latency honestly.

Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05). Runs interleaved with [pp-00001] (generator/harness) and [pp-00006] (canvas keyboard-focus verdict).

*Source: Technical Specification v1.1 §7 (P-1, P-2), §2 (Leaflet + CRS.Simple choice); Breakdown PP-002.*

## Acceptance Criteria

- [x] Prototype renders an 8000x6000 px raster in `CRS.Simple` with 500 dummy markers from the F2 fixture without functional errors.
- [x] Pan, zoom, marker-add and marker-drag interactions are measurable by the harness ([pp-00001]) via explicit timing hooks.
- [x] A full G4 measurement run on F2 produces p95 values for all four interaction classes, applying the thermal-drift protocol (warm-up, interleaved runs).
- [x] The G4 measurement report is written and archived: per class p50/p95/max, fixture id, hardware and Leaflet/browser versions.
- [x] Verdict recorded: green (p95 < 100 ms on all classes), red (any class fails), including which class(es) failed — feeding the red path (Kill or one time-boxed 2-day Tiling pivot; second red kills).

## Definition of Done

- [x] All acceptance criteria met.
- [x] G4 report committed/archived (location to be decided: `docs/spike/` suggested).
- [x] Prototype is quarantined from production code (separate directory or branch), so nothing leaks into Stage 1 unnoticed.
- [x] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §7; Breakdown PP-002.*
