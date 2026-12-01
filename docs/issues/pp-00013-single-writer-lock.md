[pp-00013] Implement single-writer campaign lock with stale detection and takeover

## Description

Milestone M1. Implements the concurrency guard per Technical Specification v1.1 §5.5: PlotPin assumes a single writer per campaign (one app instance). The guard is an OS-level lock file `campaign.lock` containing PID and timestamp:

- Acquiring a campaign creates the lock; releasing/closing removes it cleanly.
- Opening a campaign with an existing lock blocks with a clear message (second instance never silently shares write access).
- Stale-lock detection: if the locking process is dead or the heartbeat/timestamp exceeds the staleness threshold, the user gets a **takeover prompt** — never automatic silent takeover.

Epic: persistence. Depends on [pp-00012] (lock lifecycle hangs on the same save/open pipeline).

*Source: Technical Specification v1.1 §5.5; Breakdown PP-013.*

## Acceptance Criteria

- [ ] Opening a campaign while another live instance holds the lock is blocked with a readable message naming the blocking PID and start time.
- [ ] Stale locks (dead PID or exceeded staleness threshold) are detected and lead to a takeover prompt; the threshold value is a documented constant.
- [ ] Takeover rewrites the lock atomically and is journaled (lock content update, not deletion-and-recreate race).
- [ ] Clean close removes the lock; crash recovery in [pp-00014]'s load path copes with a leftover lock file correctly (tested with F-crash stale-lock fixture).
- [ ] No code path deletes a lock file it did not verify as stale.

## Definition of Done

- [ ] All acceptance criteria met.
- [ ] Integration tests cover: clean acquire, blocked second instance, stale takeover, crash leftover.
- [ ] Build green; related documentation/index updated (if the repo keeps one).

*Source: Technical Specification v1.1 §5.5; Breakdown PP-013.*
