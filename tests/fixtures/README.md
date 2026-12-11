# Fixtures

Deterministic, seeded generators — never hand-edited fixture data.
Same seed ⇒ byte-identical output (asserted per fixture test).

| Fixture | Generator | Spec |
|---|---|---|
| F0 (smoke) | `generateF0.ts` → `npm run fixture:f0` | Tiny map (512×384), 5 Pins, 3 panels, 2 Event Links, 1 route, mixed `playerVisible` — schema-valid, integrity-clean (Tech Spec v1.1 §8) |
| F1 (referential stress) | `generateF1.ts` → `npm run fixture:f1` | Planted orphans (Pin→panel, Pin→Map, Event Link endpoint), unknown fields (preserved), Pins/routes without `playerVisible` (read as `false`, S7) — schema-valid, integrity-invalid |
| F2 (perf gate) | `generateF2.ts` → `npm run fixture:f2` | 8000×6000 px map, 550 Pins, 320 panels, 900 Event Links, mixed `playerVisible`, 3 routes (Tech Spec v1.1 §8) |
| F-leak (INV-5/6) | `leakCases.ts` | Seeded adversarial visibility mixes — six maps, GM-only/shared/unreferenced panels, absent/`false` visibility, both-endpoint Event Link cases, party current + history. Schema-valid and integrity-clean; the property sweep validates every generated document. Committed JSON lands with pp-00016 |
| F-crash (JSON cases) | `crashCases.ts` | Truncated, zero-byte, non-object, wrong-major, and missing-required JSON text for the pp-00011 load-stage tests; filesystem crash artifacts land with pp-00016 |

Shared seeded helpers (PRNG, UUIDv4 stream, timestamps, serialization): `shared.ts`.

Fixture files (`F*.campaign.json`) are generated, not committed (gitignored — regenerate
with the `npm run fixture:*` scripts). Validity is unit-tested against
`schemas/campaign.schema.v1.json` via the binding in `src/domain/schema.ts`
(validation on load AND write, S6) in `f0.test.ts`, `f1.test.ts`, and `f2.test.ts`.
F3/F4 generators follow the same seeded pattern when their issues land. The F-leak
generator feeds `npm run test:leak` (see `docs/design/leak-testing.md`).
`crashCases.ts` supplies the JSON-level F-crash cases needed by pp-00011; pp-00016
expands the full F-crash suite (including filesystem artifacts).
