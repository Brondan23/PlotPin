/**
 * pp-00006 disposable canvas keyboard-focus PoC.
 *
 * Demonstrates one technique: a single DOM focus proxy (the visible
 * "Pins" button) plus a virtual cursor over a canvas-rendered Pin
 * layer. The canvas paints the focus ring; a polite live region
 * announces the active Pin; Enter opens a mock Pin card.
 *
 * Deliberately not production code: no schema, no persistence, no
 * seams, no store, no React. It exists to answer whether this keyboard
 * model is feasible and what it costs.
 */
(function () {
  'use strict';

  var MAP_WIDTH = 8000;
  var MAP_HEIGHT = 6000;
  var PIN_COUNT = 550;
  var SEED = 0xc0ffee;
  var TAU = Math.PI * 2;
  var VISIBLE_PADDING = 80;

  var CATEGORIES = [
    { id: 'location', label: 'Location', prefix: 'Village', color: '#4f9ee0' },
    { id: 'npc', label: 'NPC', prefix: 'Contact', color: '#e05555' },
    { id: 'quest', label: 'Quest', prefix: 'Rumour', color: '#e0a02e' },
    { id: 'note', label: 'Note', prefix: 'Ledger', color: '#9a5fd0' },
  ];

  function mulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function buildPins() {
    var rand = mulberry32(SEED);
    return Array.from({ length: PIN_COUNT }, function (_, index) {
      var category = CATEGORIES[index % CATEGORIES.length];
      var day = String(1 + (index % 28)).padStart(2, '0');
      return {
        id: 'pin-' + String(index + 1).padStart(3, '0'),
        index: index,
        name: category.prefix + ' ' + String(index + 1).padStart(3, '0'),
        category: category.id,
        categoryLabel: category.label,
        color: category.color,
        x: Math.round(200 + rand() * (MAP_WIDTH - 400)),
        y: Math.round(200 + rand() * (MAP_HEIGHT - 400)),
        playerVisible: index % 7 !== 0,
        visitedAt: index % 5 === 0 ? '2026-11-' + day + 'T20:00:00Z' : null,
      };
    });
  }

  var pins = buildPins();
  var visibleCount = pins.filter(function (pin) {
    return pin.playerVisible;
  }).length;

  var mapEl = document.getElementById('map');
  var pinBrowser = document.getElementById('pin-browser');
  var statusEl = document.getElementById('poc-status');
  var announcer = document.getElementById('pin-announcer');
  var pinCard = document.getElementById('pin-card');
  var pinCardTitle = document.getElementById('pin-card-title');
  var pinCardCategory = document.getElementById('pin-card-category');
  var pinCardVisibility = document.getElementById('pin-card-visibility');
  var pinCardVisited = document.getElementById('pin-card-visited');
  var pinCardClose = document.getElementById('pin-card-close');

  var map = L.map(mapEl, {
    crs: L.CRS.Simple,
    center: [MAP_HEIGHT / 2, MAP_WIDTH / 2],
    zoom: 0,
    minZoom: -3,
    maxZoom: 2,
    zoomControl: false,
    attributionControl: false,
    zoomAnimation: false,
    fadeAnimation: false,
    markerZoomAnimation: false,
    // Zoom is wheel or +/- in this PoC: no double-click zoom, no shift-drag box zoom.
    doubleClickZoom: false,
    boxZoom: false,
    // Leaflet's built-in keyboard handler focuses the canvas on mousedown and
    // binds arrows to panning, which steals the Pin cursor. We own the keys.
    keyboard: false,
  });

  map.fitBounds([
    [0, 0],
    [MAP_HEIGHT, MAP_WIDTH],
  ]);

  var canvas = document.createElement('canvas');
  canvas.id = 'pin-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  mapEl.appendChild(canvas);

  var ctx = canvas.getContext('2d');
  var dpr = 1;

  var state = {
    ready: false,
    activeIndex: null,
    browsing: false,
    cardOpen: false,
    lastDrawMs: 0,
    drawCount: 0,
  };

  var announceTimer = null;

  function announce(text) {
    window.clearTimeout(announceTimer);
    announceTimer = window.setTimeout(function () {
      announcer.textContent = text;
    }, 120);
  }

  function describePin(pin) {
    var parts = [pin.name, pin.categoryLabel];
    parts.push(pin.playerVisible ? 'Visible to players' : 'GM only');
    if (pin.visitedAt) {
      parts.push('Visited on ' + pin.visitedAt.slice(0, 10));
    }
    return parts.join(', ');
  }

  function updateStatus() {
    if (state.activeIndex === null) {
      statusEl.textContent =
        pins.length + ' pins · ' + visibleCount + ' player-visible · Tab to browse';
      return;
    }
    var active = pins[state.activeIndex];
    statusEl.textContent =
      'Pin ' +
      (state.activeIndex + 1) +
      ' of ' +
      pins.length +
      ': ' +
      active.name +
      ' · ' +
      active.categoryLabel +
      ' · ' +
      (active.playerVisible ? 'player-visible' : 'GM only') +
      ' · draw ' +
      state.lastDrawMs.toFixed(2) +
      ' ms';
  }

  function resizeCanvas() {
    var size = map.getSize();
    dpr = window.devicePixelRatio || 1;
    canvas.style.width = size.x + 'px';
    canvas.style.height = size.y + 'px';
    canvas.width = Math.max(1, Math.round(size.x * dpr));
    canvas.height = Math.max(1, Math.round(size.y * dpr));
    draw();
  }

  function drawBackground(size) {
    var gradient = ctx.createLinearGradient(0, 0, size.x, size.y);
    gradient.addColorStop(0, '#e1d1ac');
    gradient.addColorStop(0.55, '#cdbb94');
    gradient.addColorStop(1, '#b8a47e');
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size.x, size.y);

    ctx.save();
    ctx.strokeStyle = 'rgba(67, 51, 25, 0.14)';
    ctx.lineWidth = 1;
    for (var x = 0; x <= MAP_WIDTH; x += 500) {
      var top = map.latLngToContainerPoint([0, x]);
      var bottom = map.latLngToContainerPoint([MAP_HEIGHT, x]);
      ctx.beginPath();
      ctx.moveTo(top.x, top.y);
      ctx.lineTo(bottom.x, bottom.y);
      ctx.stroke();
    }
    for (var y = 0; y <= MAP_HEIGHT; y += 500) {
      var left = map.latLngToContainerPoint([y, 0]);
      var right = map.latLngToContainerPoint([y, MAP_WIDTH]);
      ctx.beginPath();
      ctx.moveTo(left.x, left.y);
      ctx.lineTo(right.x, right.y);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawPin(pin, active) {
    var point = map.latLngToContainerPoint([pin.y, pin.x]);
    if (
      point.x < -24 ||
      point.y < -24 ||
      point.x > map.getSize().x + 24 ||
      point.y > map.getSize().y + 24
    ) {
      return;
    }

    ctx.beginPath();
    ctx.arc(point.x, point.y, active ? 8 : 6.5, 0, TAU);
    ctx.fillStyle = '#121215';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(point.x, point.y, active ? 5.5 : 4.5, 0, TAU);
    if (pin.playerVisible) {
      ctx.fillStyle = pin.color;
      ctx.fill();
    } else {
      ctx.lineWidth = 2;
      ctx.strokeStyle = pin.color;
      ctx.stroke();
    }

    if (pin.visitedAt) {
      ctx.beginPath();
      ctx.arc(point.x + 7, point.y - 7, 2.5, 0, TAU);
      ctx.fillStyle = '#7fd49a';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#121215';
      ctx.stroke();
    }
  }

  function drawFocusRing(pin) {
    var point = map.latLngToContainerPoint([pin.y, pin.x]);
    ctx.save();
    ctx.beginPath();
    ctx.arc(point.x, point.y, 15, 0, TAU);
    ctx.lineWidth = 4;
    ctx.strokeStyle = '#121215';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(point.x, point.y, 11.5, 0, TAU);
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffd166';
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    var started = performance.now();
    var size = map.getSize();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.x, size.y);
    drawBackground(size);

    for (var i = 0; i < pins.length; i += 1) {
      drawPin(pins[i], i === state.activeIndex);
    }

    if (
      state.activeIndex !== null &&
      (state.browsing || state.cardOpen) &&
      pins[state.activeIndex]
    ) {
      drawFocusRing(pins[state.activeIndex]);
    }

    state.lastDrawMs = performance.now() - started;
    state.drawCount += 1;
    updateStatus();
  }

  function ensureVisible(index) {
    var pin = pins[index];
    if (!pin) return;
    var point = map.latLngToContainerPoint([pin.y, pin.x]);
    var size = map.getSize();
    if (
      point.x < VISIBLE_PADDING ||
      point.y < VISIBLE_PADDING ||
      point.x > size.x - VISIBLE_PADDING ||
      point.y > size.y - VISIBLE_PADDING
    ) {
      map.panInside([pin.y, pin.x], {
        padding: [VISIBLE_PADDING, VISIBLE_PADDING],
        animate: false,
      });
    }
  }

  function setActive(index, options) {
    var opts = options || {};
    if (!pins.length) return;
    var next = ((index % pins.length) + pins.length) % pins.length;
    state.activeIndex = next;
    if (opts.pan !== false) ensureVisible(next);
    draw();
    if (state.cardOpen) fillCard(pins[next]);
    if (opts.announce !== false) announce(describePin(pins[next]));
  }

  function findDirectionalIndex(dx, dy) {
    if (state.activeIndex === null) return 0;
    var current = pins[state.activeIndex];
    var bestIndex = null;
    var bestScore = Infinity;

    for (var i = 0; i < pins.length; i += 1) {
      if (i === state.activeIndex) continue;
      var candidate = pins[i];
      var vx = candidate.x - current.x;
      var vy = candidate.y - current.y;
      var forward = vx * dx + vy * dy;
      if (forward <= 1) continue;
      var sideways = Math.abs(vx * dy - vy * dx);
      var score = forward + sideways * 2.5;
      if (score < bestScore) {
        bestScore = score;
        bestIndex = i;
      }
    }

    return bestIndex === null ? state.activeIndex : bestIndex;
  }

  function move(dx, dy) {
    if (state.activeIndex === null) {
      setActive(0);
      return;
    }
    setActive(findDirectionalIndex(dx, dy));
  }

  function fillCard(pin) {
    pinCardTitle.textContent = pin.name;
    pinCardCategory.textContent = pin.categoryLabel;
    pinCardVisibility.textContent = pin.playerVisible ? 'Visible to players' : 'GM only';
    pinCardVisited.textContent = pin.visitedAt ? pin.visitedAt.slice(0, 10) : 'Not visited';
  }

  function openCard() {
    if (state.activeIndex === null) return;
    var pin = pins[state.activeIndex];
    fillCard(pin);
    state.cardOpen = true;
    pinCard.hidden = false;
    pinCardClose.focus();
    draw();
    announce('Pin card opened. ' + describePin(pin));
  }

  function closeCard() {
    if (!state.cardOpen) return;
    state.cardOpen = false;
    pinCard.hidden = true;
    pinBrowser.focus();
    state.browsing = true;
    draw();
    announce('Pin card closed. ' + describePin(pins[state.activeIndex]));
  }

  function nearestPinToContainerPoint(point) {
    var nearest = null;
    var nearestDistance = 18;
    for (var i = 0; i < pins.length; i += 1) {
      var pinPoint = map.latLngToContainerPoint([pins[i].y, pins[i].x]);
      var dx = pinPoint.x - point.x;
      var dy = pinPoint.y - point.y;
      var distance = Math.sqrt(dx * dx + dy * dy);
      if (distance < nearestDistance) {
        nearestDistance = distance;
        nearest = i;
      }
    }
    return nearest;
  }

  pinBrowser.addEventListener('focus', function () {
    state.browsing = true;
    if (state.activeIndex === null) {
      setActive(0);
    } else {
      draw();
      announce(describePin(pins[state.activeIndex]));
    }
  });

  pinBrowser.addEventListener('blur', function (event) {
    if (pinCard.contains(event.relatedTarget)) return;
    state.browsing = false;
    draw();
  });

  pinBrowser.addEventListener('keydown', function (event) {
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      move(1, 0);
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      move(-1, 0);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      move(0, 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      move(0, -1);
    } else if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      setActive(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      setActive(pins.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      openCard();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      state.browsing = false;
      pinBrowser.blur();
      draw();
    }
  });

  pinCardClose.addEventListener('click', closeCard);

  pinCard.addEventListener('keydown', function (event) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeCard();
      return;
    }

    var handled = true;
    if (event.key === 'ArrowRight') {
      move(1, 0);
    } else if (event.key === 'ArrowLeft') {
      move(-1, 0);
    } else if (event.key === 'ArrowDown') {
      move(0, 1);
    } else if (event.key === 'ArrowUp') {
      move(0, -1);
    } else if (event.key === 'Home') {
      setActive(0);
    } else if (event.key === 'End') {
      setActive(pins.length - 1);
    } else {
      handled = false;
    }

    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  });

  map.on('click', function (event) {
    var index = nearestPinToContainerPoint(event.containerPoint);
    if (index === null) return;
    setActive(index, { pan: false });
    if (state.cardOpen) {
      pinCardClose.focus();
    } else {
      openCard();
    }
  });

  // Global keys, so arrows move between Pins wherever focus sits (body, proxy,
  // or card). Shift+Arrow is the explicit keyboard pan; +/- is zoom.
  document.addEventListener('keydown', function (event) {
    var target = event.target;
    if (
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT')
    ) {
      return;
    }
    if (target === pinBrowser || pinCard.contains(target)) return;
    if (event.altKey || event.ctrlKey || event.metaKey) return;

    var key = event.key;

    if (key === '+' || key === '=') {
      event.preventDefault();
      map.zoomIn();
      return;
    }
    if (key === '-' || key === '_') {
      event.preventDefault();
      map.zoomOut();
      return;
    }

    if (event.shiftKey && key.indexOf('Arrow') === 0) {
      event.preventDefault();
      var step = 80;
      var dx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
      var dy = key === 'ArrowUp' ? -step : key === 'ArrowDown' ? step : 0;
      map.panBy([dx, dy], { animate: false });
      return;
    }

    var navigational =
      key === 'ArrowLeft' ||
      key === 'ArrowRight' ||
      key === 'ArrowUp' ||
      key === 'ArrowDown' ||
      key === 'Home' ||
      key === 'End';

    if (navigational) {
      event.preventDefault();
      state.browsing = true;
      if (key === 'ArrowRight') move(1, 0);
      else if (key === 'ArrowLeft') move(-1, 0);
      else if (key === 'ArrowDown') move(0, 1);
      else if (key === 'ArrowUp') move(0, -1);
      else if (key === 'Home') setActive(0);
      else setActive(pins.length - 1);
      return;
    }

    if (key === 'Enter' && !state.cardOpen && state.activeIndex !== null) {
      event.preventDefault();
      openCard();
    } else if (key === 'Escape' && state.cardOpen) {
      event.preventDefault();
      closeCard();
    }
  });

  map.on('move zoom viewreset', draw);
  map.on('resize', resizeCanvas);
  window.addEventListener('resize', resizeCanvas);

  resizeCanvas();
  state.ready = true;

  function percentile(samples, p) {
    if (!samples.length) return 0;
    var sorted = samples.slice().sort(function (a, b) {
      return a - b;
    });
    var index = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, index)];
  }

  function measureFocusMoves(count) {
    var n = count || 30;
    var samples = [];
    var start = state.activeIndex === null ? 0 : state.activeIndex;
    for (var i = 0; i < n; i += 1) {
      var started = performance.now();
      setActive(findDirectionalIndex(1, 0), { announce: false, pan: false });
      samples.push(performance.now() - started);
    }
    setActive(start, { announce: false, pan: false });
    return {
      count: samples.length,
      p50: percentile(samples, 50),
      p95: percentile(samples, 95),
      max: Math.max.apply(Math, samples),
    };
  }

  window.__PIN_FOCUS_POC__ = {
    state: state,
    pins: pins,
    map: map,
    focusIndex: function (index) {
      pinBrowser.focus();
      state.browsing = true;
      setActive(index);
    },
    move: move,
    openCard: openCard,
    closeCard: closeCard,
    measureFocusMoves: measureFocusMoves,
    summary: function () {
      return {
        pinCount: pins.length,
        playerVisibleCount: visibleCount,
        focusProxyCount: document.querySelectorAll('[data-pin-focus-proxy]').length,
        canvasAriaHidden: canvas.getAttribute('aria-hidden'),
        activeIndex: state.activeIndex,
        browsing: state.browsing,
        cardOpen: state.cardOpen,
        lastDrawMs: state.lastDrawMs,
        drawCount: state.drawCount,
        status: statusEl.textContent,
        announcer: announcer.textContent,
      };
    },
  };
})();
