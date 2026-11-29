---
description: Sweep for Player Mode visibility leaks (INV-5/6)
agent: player-boundary-auditor
---

Use the player-boundary-auditor subagent to sweep $ARGUMENTS (empty = `src/ui`, `src/domain/playerProjection.ts`, export/screenshot/clipboard paths) for INV-5/INV-6 leaks: entities with `playerVisible === false` reaching the projection, nested panel bodies or link targets leaking, ghost layer escaping GM Mode, or exports reading anything but the projection. Report file:line findings in severity order.
