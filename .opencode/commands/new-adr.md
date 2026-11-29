---
description: Draft a PlotPin ADR (seam or PlayerProjection boundary)
---

Draft a new ADR in `docs/ADRs/` for $ARGUMENTS following the repo's DoD (one ADR per seam + one for the PlayerProjection boundary):

- Status / Context / Decision / Consequences
- Which invariant(s) it protects (INV-1..6) and how it will be tested
- Seam impact: does it stay behind `storage/` or `viewport/`, or touch `projectPlayerView`?
- Open questions it does NOT decide (DD-1, DD-2, DD-5..7, OQ1, OQ4, OQ6 stay open — do not resolve unilaterally)

Use the next ADR number. Write the file and print its path.
