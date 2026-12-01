[pp-00033] Add P-6/P-7 performance budgets to CI timing

## Description

Milestone M4. Extends the performance CI coverage per Technical Specification v1.1 §7 (P-6, P-7):

- **P-6**: mode toggle + projection build <= 150 ms on F2 (advisory budget — measured and reported, not hard-blocking).
- **P-7**: the Ghost layer must not degrade P-1 when enabled — measured with ghosts on and off.
- Implementation reuses the [pp-00001] harness against the real app; timings are recorded per CI run with the alarm threshold documented.
- The results feed the [pp-00035] release-gate data; advisory violations surface as alerts, while P-1 remains the hard budget ([pp-00036] owns the hard gate).

Epic: perf. Depends on [pp-00027], [pp-00025], [pp-00032]...

*Source: Technical Specification v1.1 §7 (P-6, P-7); Breakdown PP-044.*

## Acceptance Criteria

- [ ] CI measures mode-toggle + projection-build time on F2 and records it per run; P-6 threshold (150 ms) documented.
- [ ] CI measures P-1 interaction classes with Ghost OFF and Ghost ON on F2; degradation is visible in the report (P-7).
- [ ] Advisory violations surface as CI annotations/alerts without blocking merges; the distinction from the hard P-1 gate is documented in the repo.
- [ ] Historical timing data is retained (artifact or plot) so trends are visible across the release-candidate phase.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §7; Breakdown PP-044.*
