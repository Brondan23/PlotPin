/**
 * pp-00006 disposable PoC verification.
 *
 * This is a spike check, not a production test suite. It proves the
 * keyboard path exists in Chromium: one proxy, arrow navigation,
 * live announcement, Enter/Escape card focus, and a focus-move draw
 * cost sample. It does not replace manual screen-reader testing.
 *
 * Prerequisite (same as the neighbouring G4 spike):
 *   cd spike/leaflet-prototype && npm install
 *   npx playwright install chromium
 */
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../leaflet-prototype/node_modules/playwright/index.mjs';
import { ensureVendor } from './build.mjs';
import { startPocServer } from './serve.mjs';

const here = dirname(fileURLToPath(import.meta.url));
ensureVendor();

const { server, url } = await startPocServer(here);
const browser = await chromium.launch();
let failed = false;

try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(url);
  await page.waitForFunction(() => window.__PIN_FOCUS_POC__?.state.ready === true);

  const initial = await page.evaluate(() => window.__PIN_FOCUS_POC__.summary());
  assert.equal(initial.pinCount, 550, 'PoC should load 550 Pins');
  assert.equal(initial.focusProxyCount, 1, 'exactly one DOM focus proxy');
  assert.equal(initial.canvasAriaHidden, 'true', 'canvas is hidden from assistive technology');

  const hint = await page.evaluate(() => {
    const panel = document.querySelector('.poc-help');
    if (!panel) return null;
    const style = getComputedStyle(panel);
    const rect = panel.getBoundingClientRect();
    return {
      text: panel.textContent.replace(/\s+/g, ' ').trim(),
      keys: panel.querySelectorAll('kbd').length,
      visible: style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0,
      left: rect.left,
    };
  });
  assert.ok(hint, 'visible keyboard hint panel exists');
  assert.equal(hint.visible, true, 'keyboard hint panel is visible');
  assert.ok(hint.left < 40, 'keyboard hint panel sits on the left side');
  assert.ok(hint.keys >= 6, 'keyboard hint panel lists the key model');
  assert.match(hint.text, /enter Pin browser/i, 'hint explains the Tab entry point');
  assert.match(hint.text, /open Pin card/i, 'hint explains the Enter action');

  await page.keyboard.press('Tab');
  await page.waitForFunction(() => window.__PIN_FOCUS_POC__.state.activeIndex !== null);
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    'pin-browser',
    'first Tab reaches the single focus proxy',
  );

  const first = await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex);
  await page.keyboard.press('ArrowRight');
  const afterRight = await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex);
  assert.notEqual(afterRight, first, 'ArrowRight moves the virtual cursor');

  await page.waitForTimeout(250);
  const announced = await page.evaluate(
    () => window.__PIN_FOCUS_POC__.summary().announcer,
  );
  assert.ok(announced.length > 0, 'active Pin is announced through the live region');

  await page.keyboard.press('Home');
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex),
    0,
    'Home returns to the first Pin',
  );
  await page.keyboard.press('End');
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex),
    549,
    'End jumps to the last Pin',
  );

  await page.keyboard.press('Enter');
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    'pin-card-close',
    'Enter opens the Pin card and moves focus to its close button',
  );
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.cardOpen),
    true,
    'Pin card is open',
  );

  await page.keyboard.press('Escape');
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.cardOpen),
    false,
    'Escape closes the Pin card',
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.id),
    'pin-browser',
    'focus returns to the Pin browser',
  );

  const measurement = await page.evaluate(() => window.__PIN_FOCUS_POC__.measureFocusMoves(30));
  assert.ok(measurement.p95 < 100, `focus-move draw p95 ${measurement.p95} ms < 100 ms`);

  const final = await page.evaluate(() => window.__PIN_FOCUS_POC__.summary());

  console.log(
    JSON.stringify(
      {
        ok: true,
        initial,
        afterRight,
        announced,
        measurement,
        final,
      },
      null,
      2,
    ),
  );
} catch (error) {
  failed = true;
  console.error(error);
} finally {
  await browser.close();
  server.close();
}

if (failed) process.exit(1);
