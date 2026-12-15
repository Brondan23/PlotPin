# Fixtures

Deterministic, seeded generators — never hand-edited fixture data.
Same seed ⇒ byte-identical output (asserted per fixture test and in CI).
All generation is offline using the committed TypeScript toolchain.

## Artifact policy

Generated `*.campaign.json` files are **not committed** (gitignored). The
versioned sources are the generator scripts and manifests in this folder:
F0–F4 and F-leak are regenerated with `npm run fixture:*`, while F-crash is a
manifest-as-code consumed directly by tests. F-leak's `--corpus` CLI also emits
the 50-document corpus plus `manifest.json` (names + SHA-256). CI regenerates
every generated fixture twice, compares the bytes (including the F-leak corpus),
and runs the schema/fixture tests below. No hand-edited JSON fixture is
authoritative.

| Fixture | Source | Contract |
|---|---|---|
| F0 (smoke) | `generateF0.ts` → `npm run fixture:f0` | 1000×800 tiny map, 5 Pins, 3 panels, 2 Event Links, 1 route, mixed `playerVisible` — schema-valid, integrity-clean (Tech Spec v1.1 §8) |
| F1 (referential stress) | `generateF1.ts` → `npm run fixture:f1` | Planted orphans (Pin→panel, Pin→Map, Event Link endpoint), unknown fields (preserved), Pins/routes without `playerVisible` (read as `false`, S7) — schema-valid, integrity-invalid by design |
| F2 (perf gate) | `generateF2.ts` → `npm run fixture:f2` | 8000×6000 px map, 550 Pins, 320 panels, 900 Event Links, mixed `playerVisible`, 3 routes (Tech Spec v1.1 §8); CI `bench:g4` input for pp-00035 monitoring |
| F3 (advisory mid-size campaign) | `generateF3.ts` → `npm run fixture:f3` | Explicit advisory profile: 3 Maps (4096×3072, 3200×2400, 2560×1920), 220 Pins, 120 panels, 320 Event Links, 4 routes, mixed visibility — schema-valid, integrity-clean; not a perf gate |
| F4 (advisory extreme single-image) | `generateF4.ts` → `npm run fixture:f4` | Explicit advisory profile: one 12000×9000 Map, 350 Pins, 150 panels, 450 Event Links, 2 routes, mixed visibility — schema-valid, integrity-clean; not a perf gate |
| F-crash | `crashCases.ts` manifest (tests) | Deterministic JSON cases (zero-byte, truncated, JSON null, JSON string, non-object, wrong major, missing required field, valid-JSON-invalid-schema) and filesystem artifacts (`tmp-leftover`, `stale-lock`, `corrupted-live-file`, `corrupted-live-and-backup`) consumed by `tests/domain/load.test.ts` and the persistence E2E suite |
| F-leak (INV-5/6) | `leakCases.ts` + `generateFLeak.ts` → `npm run fixture:f-leak` (and `-- --corpus <dir>`) | Seeded 50-document adversarial corpus plus default packaged document and deterministic manifest (`generateLeakManifest`, names + SHA-256): six Maps, GM-only/shared/force-hidden/no-op/visible/unreferenced panels, absent/`false` visibility, both-endpoint Event Link cases, party current + history. Schema-valid and integrity-clean by construction; every document validated and the projection sweep runs in `npm run test:leak`. Ghost Preview is runtime-only (`GhostPreview`, FR-8 — never a Campaign schema field; Tech Spec §8 reconciled), so F-leak covers every campaign source beside a ghost and the type/lint guards (LK11/LK12) own the ghost container itself. |

F3/F4 use the shared `profileFixture.ts` builder; their exact counts and map
dimensions are fixed constants in `F3_SPEC`/`F4_SPEC` because Tech Spec §8 leaves
those advisory profiles underspecified. They are deterministic schema inputs, not
replacement perf gates for F2.

F-crash is a manifest-as-code (`generateFCrashManifest(seed)`, deterministic from
the seeded F0 document) so tests never recreate crash payloads inline. Its JSON
cases fail schema/parse validation **by design** and are asserted explicitly;
its filesystem scenarios carry the artifacts (stale tmp, stale lock, truncated
live + valid `.bak` + rotation metadata, and both-files-malformed Safe Mode)
seeded before the real core runs.

Fixture tests live beside the generators: `f0.test.ts`, `f1.test.ts`,
`f2.test.ts`, `f3.test.ts`, `f4.test.ts`, `fcrash.test.ts`, and `fLeak.test.ts`.
Shared seeded helpers (PRNG, UUIDv4 stream, timestamps, serialization, SHA-256):
`shared.ts`.

```bash
npm run fixture:f0        # regenerate generated fixture files (gitignored)
npm run fixture:f1
npm run fixture:f2
npm run fixture:f3
npm run fixture:f4
npm run fixture:f-leak       # default packaged F-leak document (gitignored)
npm run fixture:f-leak -- --corpus /tmp/f-leak 15   # 50 docs + manifest.json
npm run schema:check      # schema + all fixture generator tests
npm run test:leak         # INV-5/6 boundary + F-leak corpus sweep
npm run test:persistence  # real-core E2E consuming F-crash/F1
```
