/**
 * pp-00002 — disposable Leaflet CRS.Simple measurement prototype.
 *
 * Sole purpose: be the measurement target for G4 (p95 input-to-frame
 * < 100 ms per interaction class at 8000x6000 px, F2 density).
 * Deliberately NOT production code: no schema, no persistence, no
 * seams, no store. Nothing here graduates to Stage 1 except the
 * numbers it produces (docs/spike/).
 *
 * Instrumentation contract (`window.__G4_PROTO__`, consumed by
 * measure-g4.mjs / the Playwright sampler from pp-00001):
 *   - `ready`: Promise resolving once the raster + all Pins render.
 *   - `measureSample(cls)`: Promise<number> — one input-to-frame
 *     sample in ms for cls in pan|zoom|marker-add|marker-drag.
 *     Input is dispatched, then two requestAnimationFrames are
 *     awaited, so the sample covers input -> frame paint.
 *   - Bypass honesty note: pan/zoom/drag are dispatched through the
 *     Leaflet map API (setView/panBy/setZoom/setLatLng) rather than
 *     synthesized pointer events. That measures the frame path
 *     (transform + raster + canvas redraw) honestly; it does not
 *     measure pointer-event dispatch overhead. See README caveats.
 */
(function () {
  'use strict';

  var W = 8000;
  var H = 6000;
  var statusEl = document.getElementById('status');
  var errors = [];

  function fail(message) {
    errors.push(message);
    if (statusEl) statusEl.textContent = 'error: ' + message;
  }

  var data = window.__F2_DATA__;
  if (!data || data.mapWidth !== W || data.mapHeight !== H || !Array.isArray(data.points)) {
    fail('F2 data missing or not 8000x6000 — run build.mjs first');
    window.__G4_PROTO__ = { ready: Promise.reject(new Error('F2 data missing')), errors: errors };
    return;
  }

  var map = L.map('map', {
    crs: L.CRS.Simple,
    center: [H / 2, W / 2],
    zoom: 0,
    minZoom: -3,
    maxZoom: 3,
    zoomControl: false,
    attributionControl: false,
    // Input must hit the frame path synchronously, not be smoothed.
    zoomAnimation: false,
    fadeAnimation: false,
    markerZoomAnimation: false,
  });

  var rasterLoaded = new Promise(function (resolve, reject) {
    var overlay = L.imageOverlay('raster-8000x6000.png', [
      [0, 0],
      [H, W],
    ]);
    overlay.on('load', resolve);
    overlay.on('error', function () {
      reject(new Error('raster-8000x6000.png failed to load/decode'));
    });
    overlay.addTo(map);
  });

  // Canvas renderer (Leaflet built-in): one canvas for all Pins, the
  // closest disposable stand-in for the production canvas-layer path
  // (Architecture Doc fork B2). 550 DOM markers would measure a
  // rendering strategy already rejected for Stage 1.
  var renderer = L.canvas({ padding: 0.5 });
  var pins = data.points.map(function (p) {
    return L.circleMarker([p[1], p[0]], {
      renderer: renderer,
      radius: 5,
      color: '#b00',
      weight: 1,
      fillColor: '#b00',
      fillOpacity: 0.8,
    }).addTo(map);
  });

  map.fitBounds([
    [0, 0],
    [H, W],
  ]);

  function nextFrame() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () {
        requestAnimationFrame(resolve);
      });
    });
  }

  function timed(dispatch) {
    var t0 = performance.now();
    dispatch();
    return nextFrame().then(function () {
      return performance.now() - t0;
    });
  }

  // Deterministic interaction targets (no Math.random: reproducible runs).
  var step = 0;
  var panTargets = [
    [W / 4, H / 4],
    [W / 2, H / 2],
    [(3 * W) / 4, (3 * H) / 4],
    [W / 2, H / 2],
  ];
  var zoomLevels = [-1, 0, 1, 0];

  function measurePan() {
    var i = step++;
    var t = panTargets[i % panTargets.length];
    return timed(function () {
      map.setView([t[1], t[0]], map.getZoom(), { animate: false });
    });
  }

  function measureZoom() {
    var i = step++;
    var z = zoomLevels[i % zoomLevels.length];
    return timed(function () {
      map.setZoom(z, { animate: false });
    });
  }

  function measureMarkerAdd() {
    var i = step++;
    var extra = L.circleMarker([H / 2 + (i % 50) * 10, W / 2 + (i % 50) * 10], {
      renderer: renderer,
      radius: 5,
      color: '#00b',
      fillColor: '#00b',
      fillOpacity: 0.8,
    });
    return timed(function () {
      extra.addTo(map);
    }).then(function (ms) {
      extra.remove();
      return ms;
    });
  }

  function measureMarkerDrag() {
    var i = step++;
    var pin = pins[i % pins.length];
    var ll = pin.getLatLng();
    return timed(function () {
      // One drag step: move by 2 px and redraw — the frame-path cost
      // of dragging (hit-test + canvas redraw) at F2 density.
      pin.setLatLng([ll.lat + 2, ll.lng + 2]);
    });
  }

  var MEASURERS = {
    pan: measurePan,
    zoom: measureZoom,
    'marker-add': measureMarkerAdd,
    'marker-drag': measureMarkerDrag,
  };

  window.__G4_PROTO__ = {
    ready: rasterLoaded.then(function () {
      return nextFrame();
    }),
    measureSample: function (cls) {
      var fn = MEASURERS[cls];
      if (!fn) return Promise.reject(new Error('unknown interaction class: ' + cls));
      return fn();
    },
    markerCount: pins.length,
    raster: { width: W, height: H },
    leafletVersion: L.version,
    userAgent: navigator.userAgent,
    errors: errors,
  };

  window.__G4_PROTO__.ready.then(
    function () {
      if (statusEl) {
        statusEl.textContent =
          'ready: ' + pins.length + ' Pins, raster ' + W + 'x' + H + ', Leaflet ' + L.version;
      }
    },
    function (err) {
      fail(String(err && err.message ? err.message : err));
    },
  );
})();
