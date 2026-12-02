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

  const raster = await page.evaluate(() => {
    const img = document.querySelector('.leaflet-image-layer');
    if (!(img instanceof HTMLImageElement)) return null;
    const rect = img.getBoundingClientRect();
    const poc = window.__PIN_FOCUS_POC__;
    const mapRect = document.getElementById('map').getBoundingClientRect();
    const expectedTopLeft = poc.map.latLngToContainerPoint([poc.summary().mapHeight, 0]);
    return {
      src: img.getAttribute('src'),
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      complete: img.complete,
      rect: { width: Math.round(rect.width), height: Math.round(rect.height) },
      topLeft: { left: rect.left, top: rect.top },
      expectedTopLeft: {
        left: mapRect.left + expectedTopLeft.x,
        top: mapRect.top + expectedTopLeft.y,
      },
      mapWidth: poc.summary().mapWidth,
      mapHeight: poc.summary().mapHeight,
      pinsInsideRaster: poc.pins.every(
        (pin) => pin.x >= 0 && pin.x <= poc.summary().mapWidth && pin.y >= 0 && pin.y <= poc.summary().mapHeight,
      ),
    };
  });
  assert.ok(raster, 'the wilderness raster is mounted as a Leaflet image overlay');
  assert.equal(raster.src, 'wilderness.jpg', 'raster uses the supplied example image');
  assert.equal(raster.complete, true, 'raster image finished loading');
  assert.equal(raster.naturalWidth, 1200, 'raster natural width is 1200 px');
  assert.equal(raster.naturalHeight, 717, 'raster natural height is 717 px');
  assert.equal(raster.mapWidth, 1200, 'coordinate space matches raster width');
  assert.equal(raster.mapHeight, 717, 'coordinate space matches raster height');
  assert.ok(raster.rect.width > 1000, `raster is visible at fit zoom (${raster.rect.width} px wide)`);
  assert.equal(raster.pinsInsideRaster, true, 'every Pin sits inside the raster bounds');
  assert.ok(
    Math.abs(raster.topLeft.left - raster.expectedTopLeft.left) < 2 &&
      Math.abs(raster.topLeft.top - raster.expectedTopLeft.top) < 2,
    'raster is not flipped: its top-left lands at [mapHeight, 0]',
  );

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
  assert.doesNotMatch(hint.text, /tab/i, 'hint no longer teaches a Tab entry');
  assert.doesNotMatch(hint.text, /home|end/i, 'hint no longer lists Home/End');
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

  const beforeHomeEnd = await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex);
  await page.keyboard.press('Home');
  await page.keyboard.press('End');
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex),
    beforeHomeEnd,
    'Home/End are not bound (removed from the model)',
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

  const cardPin = await page.evaluate(() => window.__PIN_FOCUS_POC__.state.activeIndex);
  await page.keyboard.press('ArrowLeft');
  const afterCardMove = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    return {
      activeIndex: poc.state.activeIndex,
      cardOpen: poc.state.cardOpen,
      title: document.getElementById('pin-card-title').textContent,
      expected: poc.pins[poc.state.activeIndex].name,
      activeElement: document.activeElement?.id,
    };
  });
  assert.notEqual(
    afterCardMove.activeIndex,
    cardPin,
    'ArrowLeft moves the active Pin while the card is open',
  );
  assert.equal(afterCardMove.cardOpen, true, 'card stays open while moving');
  assert.equal(afterCardMove.title, afterCardMove.expected, 'card content follows the active Pin');
  assert.equal(afterCardMove.activeElement, 'pin-card-close', 'focus stays on the card while moving');

  const clickTarget = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const rect = document.getElementById('map').getBoundingClientRect();
    const candidate = poc.pins.find((pin) => {
      const point = poc.map.latLngToContainerPoint([pin.y, pin.x]);
      return (
        pin.index !== poc.state.activeIndex &&
        point.x > 220 &&
        point.y > 220 &&
        point.x < rect.width - 440 &&
        point.y < rect.height - 120
      );
    });
    if (!candidate) return null;
    const point = poc.map.latLngToContainerPoint([candidate.y, candidate.x]);
    return { x: rect.left + point.x, y: rect.top + point.y, name: candidate.name };
  });
  assert.ok(clickTarget, 'found an on-screen Pin away from the panels to click');

  await page.mouse.click(clickTarget.x, clickTarget.y);
  const afterClick = await page.evaluate(() => ({
    cardOpen: window.__PIN_FOCUS_POC__.state.cardOpen,
    title: document.getElementById('pin-card-title').textContent,
    activeElement: document.activeElement?.id,
  }));
  assert.equal(afterClick.cardOpen, true, 'clicking another Pin keeps the card open');
  assert.equal(afterClick.title, clickTarget.name, 'clicking another Pin updates the card content');
  assert.equal(afterClick.activeElement, 'pin-card-close', 'clicking a Pin returns focus to the card');

  await page.keyboard.press('ArrowRight');
  const afterClickMove = await page.evaluate(() => ({
    activeIndex: window.__PIN_FOCUS_POC__.state.activeIndex,
    cardOpen: window.__PIN_FOCUS_POC__.state.cardOpen,
  }));
  assert.equal(afterClickMove.cardOpen, true, 'arrows still work after a mouse click');
  assert.equal(
    await page.evaluate(() => document.getElementById('pin-card-title').textContent),
    await page.evaluate(
      () => window.__PIN_FOCUS_POC__.pins[window.__PIN_FOCUS_POC__.state.activeIndex].name,
    ),
    'card stays in sync after keyboard movement from the card',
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

  const zoomBefore = await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom());
  const dblPoint = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const rect = document.getElementById('map').getBoundingClientRect();
    const pin = poc.pins.find((candidate) => {
      const point = poc.map.latLngToContainerPoint([candidate.y, candidate.x]);
      return (
        point.x > 240 && point.y > 260 && point.x < rect.width - 440 && point.y < rect.height - 140
      );
    });
    if (!pin) return null;
    const point = poc.map.latLngToContainerPoint([pin.y, pin.x]);
    return { x: rect.left + point.x, y: rect.top + point.y };
  });
  assert.ok(dblPoint, 'found a Pin to double-click');

  await page.mouse.dblclick(dblPoint.x, dblPoint.y);
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom()),
    zoomBefore,
    'double-clicking a Pin does not zoom',
  );
  if (await page.evaluate(() => window.__PIN_FOCUS_POC__.state.cardOpen)) {
    await page.keyboard.press('Escape');
  }

  const clickPoint = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const rect = document.getElementById('map').getBoundingClientRect();
    const pin = poc.pins.find((candidate) => {
      const point = poc.map.latLngToContainerPoint([candidate.y, candidate.x]);
      return (
        point.x > 240 && point.y > 260 && point.x < rect.width - 440 && point.y < rect.height - 140
      );
    });
    if (!pin) return null;
    const point = poc.map.latLngToContainerPoint([pin.y, pin.x]);
    return { x: rect.left + point.x, y: rect.top + point.y, name: pin.name };
  });
  assert.ok(clickPoint, 'found a Pin to click');

  await page.mouse.click(clickPoint.x, clickPoint.y);
  const afterOpenClick = await page.evaluate(() => ({
    cardOpen: window.__PIN_FOCUS_POC__.state.cardOpen,
    title: document.getElementById('pin-card-title').textContent,
    activeElement: document.activeElement?.id,
  }));
  assert.equal(afterOpenClick.cardOpen, true, 'left-clicking a Pin opens the Pin card');
  assert.equal(afterOpenClick.title, clickPoint.name, 'the opened card shows the clicked Pin');
  assert.equal(
    afterOpenClick.activeElement,
    'pin-card-close',
    'clicking a Pin focuses the card close button',
  );

  await page.keyboard.press('Escape');
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.state.cardOpen),
    false,
    'Escape closes the card opened by mouse',
  );

  const emptyPoint = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const rect = document.getElementById('map').getBoundingClientRect();
    for (let x = 260; x < rect.width - 460; x += 24) {
      for (let y = 280; y < rect.height - 40; y += 24) {
        const free = poc.pins.every((pin) => {
          const p = poc.map.latLngToContainerPoint([pin.y, pin.x]);
          return Math.hypot(p.x - x, p.y - y) > 28;
        });
        if (free) return { x: rect.left + x, y: rect.top + y };
      }
    }
    return null;
  });
  assert.ok(emptyPoint, 'found empty canvas away from every Pin');

  const beforeEmpty = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const c = poc.map.getCenter();
    return { active: poc.state.activeIndex, center: [c.lat, c.lng] };
  });

  await page.mouse.click(emptyPoint.x, emptyPoint.y);
  assert.equal(
    await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName),
    'BODY',
    'clicking empty canvas does not focus the canvas',
  );

  await page.keyboard.press('ArrowRight');
  const afterEmpty = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    const c = poc.map.getCenter();
    return { active: poc.state.activeIndex, center: [c.lat, c.lng], browsing: poc.state.browsing };
  });
  assert.notEqual(
    afterEmpty.active,
    beforeEmpty.active,
    'arrows still move between Pins after clicking empty canvas',
  );
  assert.deepEqual(afterEmpty.center, beforeEmpty.center, 'arrows do not pan the canvas');
  assert.equal(afterEmpty.browsing, true, 'arrow navigation re-arms the focus ring');

  await page.keyboard.press('Shift+ArrowRight');
  await page.waitForTimeout(120);
  const afterPan = await page.evaluate(() => {
    const c = window.__PIN_FOCUS_POC__.map.getCenter();
    return [c.lat, c.lng];
  });
  assert.notDeepEqual(afterPan, beforeEmpty.center, 'Shift+Arrow pans the map');

  const zoomBeforeWheel = await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom());
  await page.mouse.move(720, 450);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(400);
  assert.ok(
    (await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom())) > zoomBeforeWheel,
    'mouse wheel still zooms in',
  );

  const zoomBeforeKeys = await page.evaluate(() => {
    const poc = window.__PIN_FOCUS_POC__;
    poc.map.setZoom(0);
    return poc.map.getZoom();
  });
  await page.waitForTimeout(250);
  await page.keyboard.press('+');
  await page.waitForTimeout(400);
  assert.ok(
    (await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom())) > zoomBeforeKeys,
    'keyboard + still zooms in',
  );
  await page.keyboard.press('-');
  await page.waitForTimeout(400);
  assert.equal(
    await page.evaluate(() => window.__PIN_FOCUS_POC__.map.getZoom()),
    zoomBeforeKeys,
    'keyboard - still zooms out',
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
