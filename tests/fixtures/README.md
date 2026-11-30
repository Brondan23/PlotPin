# Fixtures

Deterministic, seeded generators — never hand-edited fixture data.
Same seed ⇒ byte-identical output (asserted in `f2.test.ts`).

| Fixture | Generator | Spec |
|---|---|---|
| F2 (perf gate) | `generateF2.ts` → `npm run fixture:f2` | 8000×6000 px map, 550 Pins, 320 panels, 900 Event Links, mixed `playerVisible`, 3 routes (Tech Spec v1.1 §8) |

F2 output (`F2.campaign.json`) is generated, not committed. Validity is
unit-tested against `schemas/campaign.schema.v1.json` in `f2.test.ts`.
F0/F1/F3/F4/F-crash/F-leak generators follow the same seeded pattern
when their issues land.
