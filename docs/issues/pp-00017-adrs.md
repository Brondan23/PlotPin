[pp-00017] Write ADRs for both seams and the projection boundary

## Description

Milestone M1. Produces the three Architecture Decision Records required by Technical Specification v1.1 §13:

1. **Storage Seam ADR**: what the seam abstracts (all disk I/O: load, atomic write, backup rotation, recovery), why it is exactly one seam, and the geo/transform non-placement decision (transforms never in this layer).
2. **Viewport Seam ADR**: raster source abstraction + coordinate mapping as the only home of image-to-screen transforms; the tiling swap contract (R1.4 must land without signature changes elsewhere); the binding condition from the OQ6 ruling that any future georef transform never lives in the render path (T1–T4).
3. **PlayerProjection boundary ADR**: why Player Mode reads through exactly one pure function; the fail-safe default rationale (S7); the INV-6 ghost exception documentation duty; the enforcement mechanism (lint rule from [pp-00015]).

These ADRs are the decision documentation for future contributors and auditors — they record *why*, referencing the frozen specs, not restating them.

Epic: foundation (docs). Depends on [pp-00012] and [pp-00015] being landed (ADRs document implemented decisions).

*Source: Technical Specification v1.1 §3, §5.6, §13; Breakdown PP-017.*

## Acceptance Criteria

- [ ] Three ADRs exist (`docs/adr/`, numbered), each stating context, decision, consequences, and rejection reasons for at least one alternative.
- [ ] The Viewport Seam ADR records the tiling swap contract and the T1–T4 render-path prohibition as binding conditions.
- [ ] The PlayerProjection ADR documents the INV-6 exception duty and references the lint enforcement from [pp-00015].
- [ ] Each ADR references its frozen source (technical specification section, design handoff decision) so decisions survive without chat context.
- [ ] ADRs are reviewed and merged (reviewer noted in the PR/commit).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Documentation index updated with ADR links (if the repo keeps one).
- [ ] No conflicts between ADR statements and implemented code (checked during [pp-00020] viewport seam implementation).

*Source: Technical Specification v1.1 §3, §13; Breakdown PP-017.*
