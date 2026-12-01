[pp-00001] Build G4 measurement setup with F2 fixture and timing harness

## Description

Stage 0 spike, first of four exit artifacts. We need a reproducible, trustworthy measurement of map interaction latency (product Goal G4: p95 input-to-frame < 100 ms at map sizes >= 8000x6000 px) before any implementation decision is taken.

G4 is operationally defined as **p95 input-to-frame latency per interaction class** (pan / zoom / marker-add / marker-drag), measured on deterministically generated fixtures, with the thermal-drift protocol applied (warm-up phase, interleaved runs — a single cold burst is not a pass).

This issue covers the *measurement infrastructure*:
- Fixture generator producing F2: 8000x6000 px map, 500+ markers, 300+ panels, dense event links, mixed visibility, 3 routes.
- A timing harness (Playwright-based or equivalent) that instruments input-to-frame latency per interaction class and emits a p95 report.
- Documentation of the measurement protocol (warm-up, interleave count, hardware note) in a harness README.

Depends on nothing; runs interleaved with [pp-00002] (whose prototype is the measurement target). Blocks [pp-00006] indirectly and M0 overall. Part of Milestone M0 (Stage 0 Spike, 2026-12-01 to 2026-12-05).

*Source: Technical Specification v1.1 §7, §8; Issue & Milestone Breakdown PP-001.*

## Acceptance Criteria

- [x] Fixture generator script deterministically produces F2 (8000x6000 px map, 500+ markers, 300+ panels, dense links, mixed `playerVisible`, 3 routes); regeneration is stable given the same seed.
- [x] Timing harness measures p95 input-to-frame latency separately for pan, zoom, marker-add and marker-drag.
- [x] Harness README documents the thermal-drift protocol: warm-up runs and interleaved measurement passes; the protocol forbids accepting a single cold run as a pass.
- [x] A generated run produces a machine-readable report (per interaction class: p50/p95/max, run count, fixture id, hardware note).
- [x] The generator runs in CI without network access and in under 60 seconds wall clock on the reference machine.

## Definition of Done

- [x] All acceptance criteria met.
- [x] Build green; fixture validity is unit-tested against the JSON Schema from [pp-00004].
- [x] Harness README updated in the repo; measurement protocol reviewed by a second team member.
- [x] Related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §7 (P-1..P-4), §8; Breakdown PP-001.*
