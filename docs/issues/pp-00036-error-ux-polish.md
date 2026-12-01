[pp-00036] Polish error handling and recovery UX with frozen copy

## Description

Milestone M5. Closes the error/UX polish per Technical Specification v1.1 §9 using the frozen copy spec — strings are adopted, not invented:

- Every error is actionable: what happened, what the user can do (Retry / Open folder / Restore backup / Report). No dead-end dialogs.
- No path shows "saved" without a validated, fsynced write having completed (honest dirty-state rules).
- Dirty-state indicator always visible; close-with-changes prompts save; a **failed save blocks close** with the choice: retry, or quit anyway (discarding) requires typed confirmation.
- Recovery Mode, Safe Mode, and the corrupt-evidence views ([pp-00014]) get their polished, copy-frozen surfaces.
- Recovery strings obey the conditional truth claim: "Nothing was lost" appears only where the invariant-backed guarantee holds (gate from [pp-00025]).
- Full DE/EN completeness audit across error, recovery, safe-mode, and dirty-state surfaces.

Epic: ux. Depends on [pp-00014], [pp-00025].

*Source: Technical Specification v1.1 §9; Breakdown PP-051.*

## Acceptance Criteria

- [ ] Audit of all error paths: each dialog/notice names the problem and offers at least one actionable recovery option (checklist documented per surface).
- [ ] Failed save blocks close with retry / typed-confirmation quit-anyway (E2E test).
- [ ] "Saved" indication appears only after a validated, fsynced write (integration assertion, not just UI claim).
- [ ] All error/recovery/safe-mode strings are from the frozen catalog, DE/EN complete; no hardcoded leftovers (grep gate green).
- [ ] Conditional copy rule verified: "Nothing was lost" gated by the INV-1..3 status check.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] E2E tests for the close-guard and recovery flows land in the [pp-00034] suite.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §9; Breakdown PP-051.*
