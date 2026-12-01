[pp-00040] Write README quickstart and ship the example campaign

## Description

Milestone M5, P2. Produces the end-user-facing documentation and the example campaign per Technical Specification v1.1 §13:

- **Quickstart README**: install, first launch, create first campaign, import a map, place first pin — the G1 flow written down for users who *do* want docs (the product targets no-docs usability, but zero docs is not the goal).
- Guarantee statements for users, phrased exactly per the truth-claim rules: data-loss protections described as what they are (atomic writes, `.bak` recovery) with the "Nothing was lost" copy appearing only under its invariant-backed condition ([pp-00025] gate).
- **Example campaign**: generated via the fixture tooling (F0-class content, human-plausible: a small map, a handful of pins with mixed visibility, a couple of panels and event links), shipped in the repo or release artifacts; demonstrates both modes when toggled.
- Terminology contract in docs: Pin/Map/Campaign/Event — never "marker" outside code contexts.

Epic: release (docs). Depends on [pp-00016] (fixtures tooling), [pp-00023] (funnel to document).

*Source: Technical Specification v1.1 §13; Breakdown PP-054.*

## Acceptance Criteria

- [ ] Quickstart covers install + first-campaign-to-first-pin in a walkthrough a new user can follow without chat context.
- [ ] Example campaign validates against the frozen schema, loads in the RC build, and demonstrates GM/Player mode difference (mixed visibility pins).
- [ ] Documentation respects the terminology contract (grep clean of "marker" outside code blocks).
- [ ] "Nothing was lost" phrasing, if used, complies with the conditional-copy gate; guarantee descriptions match implemented behavior.
- [ ] Docs reviewed by someone who did not write the feature (fresh-eyes check noted).

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §13; Breakdown PP-054.*
