# Fixtures

Deterministic, seeded generators — never hand-edited fixture data.
Same seed ⇒ byte-identical output (asserted per fixture test).

| Fixture | Generator | Spec |
|---|---|---|
| F0 (smoke) | `generateF0.ts` → `npm run fixture:f0` | Tiny map (512×384), 5 Pins, 3 panels, 2 Event Links, 1 route, mixed `playerVisible` — schema-valid, integrity-clean (Tech Spec v1.1 §8) |
| F1 (referential stress) | `generateF1.ts` → `npm run fixture:f1` | Planted orphans (Pin→panel, Pin→Map, Event Link endpoint), unknown fields (preserved), Pins/routes without `playerVisible` (read as `false`, S7) — schema-valid, integrity-invalid |
| F2 (perf gate) | `generateF2.ts` → `npm run fixture:f2` | 8000×6000 px map, 550 Pins, 320 panels, 900 Event Links, mixed `playerVisible`, 3 routes (Tech Spec v1.1 §8) |

Shared seeded helpers (PRNG, UUIDv4 stream, timestamps, serialization): `seeded.ts`.

Fixture files (`F*.campaign.json`) are generated, not committed (gitignored — regenerate
with the `npm run fixture:*` scripts). Validity is unit-tested against
`schemas/campaign.schema.v1.json` via the binding in `src/domain/schema.ts`
(validation on load AND write, S6) in `f0.test.ts`, `f1.test.ts`, and `f2.test.ts`.
F3/F4/F-crash/F-leak generators follow the same seeded pattern when their issues land.
