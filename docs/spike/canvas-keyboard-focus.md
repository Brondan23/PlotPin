# Canvas Keyboard-Focus Spike — Verdict (pp-00006)

**Status:** Complete · **Date:** 2026-12-02 · **Issue:** pp-00006
**Scope:** Stage 0 research spike. Throwaway PoC: [`spike/canvas-keyboard-focus/`](../../spike/canvas-keyboard-focus/README.md). Nothing in that folder is production code.
**Sign-off:** Accepted by the project owner on 2026-12-02 after walking the PoC and an independent verification run (Playwright `verify.mjs`: exactly one focus proxy, arrow-key spatial movement, live-region announcement text, Enter/Escape card cycle, canvas `aria-hidden`). Green light for the ten M2 recommendations.

## Verdict

**Feasible — with a single DOM focus proxy and a virtual cursor.** A canvas-rendered Pin layer can be keyboard-operable without switching to a DOM/SVG Pin renderer.

The recommended model:

- **one** DOM focus stop for the Pin layer (a screen‑reader‑only “Pins” button next to/over the map, accessible name “Browse pins”);
- **arrows** move the active Pin (no Home/End bindings — dropped as
  non-essential for this tool);
- **Enter** opens the Pin card, **Escape** closes it and returns focus;
- a left click on a Pin opens the same card;
- zoom is mouse-wheel or `+` / `-`: no double-click zoom, no shift-drag box zoom;
- plain arrows always move between Pins; **Shift+Arrow** pans the map, so no
  key means two things depending on where focus happens to be;
- the card stays in sync: arrows keep moving between Pins while it is open,
  and clicking another Pin updates the open card in place;
- the canvas paints a high-contrast focus ring around the active Pin;
- a polite live region announces the active Pin;
- the canvas is `aria-hidden="true"` because the proxy carries the semantics;
- the Pin list and lookup remain the direct-access path and the screen-reader fallback.

There must **not** be one Tab stop per Pin. The correct reading of “Tab traversal” is: Tab enters the Pin browser once; arrows move within it. At F2 density (500+ Pins), per-Pin Tab stops would be an accessibility anti-pattern, not a feature.

**Estimated production cost:** 3–5 developer days for the focus controller, proxy UI, canvas ring, pan-into-view, focus restore, automated keyboard E2E, and one manual screen-reader pass. No renderer change. The Pin list/lookup work is already planned separately.

## Why this question exists

The frozen wireframes assume Pins are keyboard-focusable, but the architecture deliberately chooses a canvas Pin layer (fork B2) to protect the G4 frame budget. Canvas has no focusable children. The existing architecture doc names the Pin list and lookup as the mitigation; this spike tests whether the map itself can also expose a keyboard cursor without giving up the canvas.

The relevant WCAG 2.2 obligations are keyboard operability (2.1.1), visible focus (2.4.7), focus not obscured (2.4.11), and name/role/value for interactive components (4.1.2). The PoC targets the first three directly; the fourth is carried by the native button plus live-region text.

## What was built

[`spike/canvas-keyboard-focus/`](../../spike/canvas-keyboard-focus/README.md) is a disposable Leaflet 1.9.4 `CRS.Simple` page with 550 synthetic Pins at 8000×6000. It renders Pins into one canvas, exposes exactly one DOM focus proxy, and implements the keyboard model above. It also includes a mock read-only Pin card and a `verify.mjs` Playwright check.

The PoC uses the same “canvas pixels, DOM meaning” split recommended by established canvas-chart accessibility practice: a parallel focus surface carries keyboard and screen-reader semantics, while the bitmap only paints.

## Alternatives compared

| Technique | Complexity | DOM / latency impact | A11y conformance risk | Fit with PlotPin |
|---|---|---|---|---|
| **Single focus proxy + virtual cursor** *(chosen)* | Medium: keyboard state machine, live region, focus card | O(1) DOM; ring redraw only on keypress/view change. PoC: focus-move draw p95 **≈0.2–0.8 ms** at 550 Pins (Chromium 159, headless, 1440×900). | Medium until a manual AT pass; custom composite model must be explained clearly. | High: preserves canvas and frame-path discipline; proxy belongs to the UI/viewport bridge, not the draw loop. |
| **Per-visible-pin DOM proxies** (roving `tabindex`) | Medium-high: proxy positions must track pan/zoom; offscreen focus and rebuild rules | O(visible) DOM, typically <100 nodes; no canvas cost, but more focus/position bookkeeping | Low-medium: native focus events and names are the most reliable. | Medium: reintroduces a DOM layer the canvas choice tried to avoid. Viable fallback; weaker at 5,000+ Pins. |
| **Pin list / lookup only** | Low: list rows + existing lookup work | O(n) accessible list, usually virtualized; negligible canvas impact | Low: native controls and names; no custom map-focus model. | High as a complement, insufficient alone: it does not give keyboard users a focus ring on the map Pin, which the wireframe expectation implies. |
| **Switch renderer to DOM/SVG Pins** | High: overturns fork B2 and re-opens G4 | O(n) DOM in the hot path; 550+ nodes during pan/zoom | Low: native focus is easy. | Low: contradicts the measured architecture and the reason the canvas exists. Rejected. |

Only the single-proxy technique was built. The other rows are desk evaluations against the architecture, not implemented prototypes. The comparison is enough to justify the chosen technique, but the screen-reader caveat below is the part that must be closed before alpha.

## Cost estimate against P-1

- **DOM cost:** one focus proxy; the canvas remains the only Pin renderer.
- **Per-frame cost during pan/zoom:** none added by the proxy. The canvas already redraws; the focus ring is one additional stroke pass when it is visible.
- **Per-keypress cost:** update active index, optionally pan the active Pin into view, redraw the canvas, update the live region after a short debounce. The PoC measured a p95 of **≈0.2–0.8 ms** for 30 focus moves over 550 Pins across runs; the initial full draw was **≈3 ms**. These are spike numbers, not a substitute for the formal P-1/P-2 gate in pp-00035.
- **Memory:** one extra object of active-index state; no per-Pin DOM.

## Recommendations for M2

1. **Keyboard surface:** add one visually hidden button labelled “Pins” (accessible name “Browse pins”) adjacent to or over the map. It is the single focus proxy. Do not create a Tab stop per Pin.
2. **Key model:** arrows move spatially; Enter opens the read-only Pin card; Escape closes it and returns focus to the proxy; Tab leaves the browser without a trap. Home/End were prototyped and dropped: they are not common end-user inputs for this tool, and the arrow cursor plus Pin list cover the need. Plain arrows must **always** mean “move between Pins”.
3. **Do not use Leaflet's keyboard handler.** It makes the map container focusable, focuses it on mousedown, and binds document-level arrows to panning, so any click on empty canvas silently steals the Pin cursor. Disable it (`keyboard: false`) and own the key model: Shift+Arrow pans, `+`/`-` zooms.
4. **Focus ring:** draw the active ring in the canvas using a two-tone stroke (dark casing + high-contrast gold) so it survives parchment, mid-tone, and dark terrain. Reuse the frozen pin double-ring language rather than inventing a new visual.
5. **Visibility:** pan the active Pin into view with a padded margin (WCAG 2.4.11). Do not rely on a ring that can sit under a panel.
6. **Announcements:** `aria-live="polite"`, `aria-atomic="true"`, debounced around 120 ms. Announce name, category, player visibility, and visited state. Do not announce every repaint.
7. **Canvas semantics:** keep the canvas `aria-hidden="true"`; the proxy and live region carry meaning. The Pin card should be a non-modal `role="dialog"` or a focused panel with a clear close action and focus restoration.
8. **Complete path:** keep the Pin list and `Ctrl/Cmd+K` lookup as direct-access alternatives. They are not a reason to skip the map cursor; they are how a screen-reader user can reach any Pin without spatial navigation.
9. **Zoom gestures:** the PoC turns off double-click zoom and shift-drag box zoom, because a click on a Pin is the selection gesture. Wheel and `+`/`-` zoom instead. Production may restore double-click zoom on the map background, but double-clicking a Pin must never zoom; confirm alongside DD-5.
10. **Tests:** add a keyboard E2E that asserts one proxy, arrow movement, announcement text, Enter/Escape focus behavior, and no per-Pin Tab stops. Add a manual AT pass (NVDA/Orca/VoiceOver) before alpha.

## Handover

- This verdict is referenced from the M2 Pin issues pp-00019 and pp-00020.
- The PoC's Pin card is a non-modal inspector that follows the active Pin. If the frozen wireframe expects a modal editor, that is an M2 design decision, not a spike result.
- Design track input (Handoff Rev. 2 / Iteration 5): the “Pins” control wording/placement, focus-ring treatment on the three frozen contrast cases, whether the Pin browser is always visible or appears with the map toolbar, and the zoom-gesture decision in recommendation 9. One informal data point from this spike: rendering the 550-Pin layer over a real 1200×717 campaign raster (trial only, since reverted) came close to the intended look, so the canvas-drawn Pin language is worth carrying into the wireframe review.
- The spike does **not** decide DD-5 (GM/Player shortcuts) or DD-7 (pin-overlap rule).

## Caveats

- The PoC uses synthetic 550-Pin data, not the generated F2 fixture. Focus cost is dominated by the single canvas redraw, not by Pin data provenance; production still re-measures under pp-00035.
- Verification is Chromium headless keyboard behavior only. It is **not** a screen-reader test. Manual AT testing remains required before this can be called conformant.
- Forced-colors / Windows high-contrast mode is untested. Canvas pixels ignore system colors, so the focus ring needs a fallback (DOM ring, `prefers-contrast` variant, or both) before conformance is claimed.
- Pan-into-view exists in the PoC but is not asserted at viewport edges. Production needs a WCAG 2.4.11 test that the active Pin never lands under the help panel, the card, or a toolbar.
- Spatial arrow order is a directional heuristic. Production should test edge cases (clustered Pins, Pins under panels, zoom extremes) and may need a deterministic reading-order fallback.
- The PoC does not attempt RTL, touch, or 5,000+ Pin variants.
