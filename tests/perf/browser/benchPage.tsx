/**
 * Browser side of the F2 viewport benchmark (pp-00049, GitHub #84).
 *
 * Mounts the production `MapViewport` (React bridge) over the production
 * `createFullImageRasterSource` and Leaflet surface, feeds it the F2 Map and its 550
 * Pins, and exposes `window.__PP_BENCH__` for the Node driver. Everything measured
 * runs in this page: each sample is timed from dispatch until two frames are painted,
 * and the frame probe attributes work to each sample.
 *
 * Interaction classes map onto the frame path as follows (see the report caveats):
 * - pan / zoom: a keydown DOM event dispatched on the "Browse pins" focus proxy. The
 *   React handler and the seam's `handleKey` take it exactly as they would a key press.
 * - marker-add / marker-drag: Pin-set updates through the seam's `setMarkers` port.
 *   There is no Pin CRUD or drag gesture yet (#16, #17, #19); these measure the work a
 *   changed Pin set costs on the canvas layer.
 */
import './reactCommitHook.js'; // Must load before react-dom so the commit hook is in place.
import { version as leafletVersion } from 'leaflet';
import { createRoot, type Root } from 'react-dom/client';
import type { CampaignDoc, CampaignMap, Marker } from '../../../src/domain/campaign.js';
import { MapViewport } from '../../../src/ui/MapViewport.js';
import '../../../src/ui/App.css';
import { createCoordMapper } from '../../../src/viewport/coordMapper.js';
import { createFullImageRasterSource } from '../../../src/viewport/fullImageRasterSource.js';
import { createLeafletMapSurface, type MapSurface } from '../../../src/viewport/leafletMapSurface.js';
import type { RasterSource } from '../../../src/viewport/RasterSource.js';
import {
  INTERACTION_CLASSES,
  runHarnessAsync,
  type AsyncSampler,
  type InteractionClass,
  type ProtocolConfig,
} from '../harness.js';
import {
  diffFrameCounters,
  emptyFrameCounters,
  sumFrameCounters,
  type FrameCounterName,
  type FrameCounters,
} from '../viewportReport.js';
import { createFrameProbe, type FrameProbe } from './frameProbe.js';
import { reactCommits } from './reactCommitHook.js';

export interface BenchPrepareInput {
  readonly campaign: CampaignDoc;
  /** The F2 Map's raster, as PNG bytes (base64). Read through the raster port only. */
  readonly rasterPngBase64: string;
}

export interface BenchPrepared {
  readonly leafletVersion: string;
  readonly pinCount: number;
  /** The map container's size in CSS pixels, as laid out in this page. */
  readonly containerWidth: number;
  readonly containerHeight: number;
  /** Commits seen so far; zero would mean the commit hook is not working. */
  readonly reactCommitsSeen: number;
  /** Counters the probe failed to see move in its positive control. Must be empty. */
  readonly probeBlindSpots: readonly FrameCounterName[];
}

export interface BenchRunResult {
  /** Input-to-frame latency per measured sample. */
  readonly samples: Record<InteractionClass, number[]>;
  /** Synchronous work per measured sample: dispatch until the handlers return. */
  readonly frameWork: Record<InteractionClass, number[]>;
  readonly frameCounters: Record<InteractionClass, FrameCounters>;
}

export interface BenchApi {
  prepare(input: BenchPrepareInput): Promise<BenchPrepared>;
  run(protocol: ProtocolConfig): Promise<BenchRunResult>;
}

declare global {
  interface Window {
    __PP_BENCH__: BenchApi;
  }
}

/** Basepath handed to the raster port; the port ignores it and serves the F2 bytes. */
const BENCH_BASE_PATH = 'bench://f2';
/** Pin id for the extra Pin the marker-add class adds, outside the F2 id space. */
const EXTRA_PIN_ID = '00000000-0000-4000-8000-00000000f2ff';
/** Pixels the marker-drag class moves the first Pin by, alternating direction. */
const DRAG_OFFSET_PX = 40;
/** How long to wait for the F2 raster to decode before failing the run. */
const RASTER_DECODE_TIMEOUT_MS = 30_000;

interface Interaction {
  /** The timed input. Dispatched synchronously; the sample ends after two painted frames. */
  perform(): void;
  /** Returns the scene to its base state after the timed window. Not measured. */
  restore(): void;
}

const noop = (): void => undefined;

/** One fresh value per interaction class, keyed like the harness results. */
function perClass<T>(make: () => T): Record<InteractionClass, T> {
  return Object.fromEntries(INTERACTION_CLASSES.map((cls) => [cls, make()])) as Record<InteractionClass, T>;
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    requestAnimationFrame(() => {
      resolve();
    });
  });
}

/** Two frames: the input's effects are on screen, the way the G4 spike defined a sample. */
async function twoFrames(): Promise<void> {
  await nextFrame();
  await nextFrame();
}

function decodeBase64(encoded: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(encoded), (character) => character.charCodeAt(0));
}

async function waitForRasterDecoded(): Promise<void> {
  const deadline = performance.now() + RASTER_DECODE_TIMEOUT_MS;
  while (performance.now() < deadline) {
    const image = document.querySelector<HTMLImageElement>('.leaflet-image-layer');
    if (image?.complete === true && image.naturalWidth > 0) return;
    await nextFrame();
  }
  throw new Error('F2 raster did not decode within the bench timeout');
}

function createBenchApi(probe: FrameProbe): BenchApi {
  let surface: MapSurface | null = null;
  let mounted: { readonly mapId: string; readonly pins: readonly Marker[] } | null = null;
  /** Alternates each class's direction so pan, zoom and drag return to their base state. */
  const turn: Record<InteractionClass, boolean> = {
    pan: false,
    zoom: false,
    'marker-add': false,
    'marker-drag': false,
  };
  /** Counters and synchronous work of the sample that just finished; read in `onSample`. */
  let lastDelta: FrameCounters = emptyFrameCounters();
  let lastWork = 0;

  function requireSurface(): MapSurface {
    if (surface === null) throw new Error('bench surface is not mounted; call prepare first');
    return surface;
  }

  function requireMounted(): { readonly mapId: string; readonly pins: readonly Marker[] } {
    if (mounted === null) throw new Error('bench scene is not prepared; call prepare first');
    return mounted;
  }

  /** The "Browse pins" proxy is the only keyboard entry to the Map surface (pp-00048). */
  function pressKey(key: string, shiftKey: boolean): void {
    const proxy = document.querySelector<HTMLElement>('.map-pin-proxy');
    if (proxy === null) throw new Error('Browse pins proxy is not mounted');
    proxy.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true, cancelable: true }));
  }

  function setPins(pins: readonly Marker[]): void {
    requireSurface().setMarkers(requireMounted().mapId, pins);
  }

  function interactionFor(cls: InteractionClass): Interaction {
    turn[cls] = !turn[cls];
    const forward = turn[cls];
    const { pins } = requireMounted();
    switch (cls) {
      case 'pan':
        return { perform: () => { pressKey(forward ? 'ArrowRight' : 'ArrowLeft', true); }, restore: noop };
      case 'zoom':
        return { perform: () => { pressKey(forward ? '+' : '-', false); }, restore: noop };
      case 'marker-add': {
        const [first] = pins;
        if (first === undefined) throw new Error('F2 Map has no Pins to add beside');
        const extra: Marker = { ...first, id: EXTRA_PIN_ID };
        return { perform: () => { setPins([...pins, extra]); }, restore: () => { setPins(pins); } };
      }
      case 'marker-drag': {
        const [first, ...rest] = pins;
        if (first === undefined) throw new Error('F2 Map has no Pins to move');
        const offset = forward ? DRAG_OFFSET_PX : -DRAG_OFFSET_PX;
        const moved: Marker = { ...first, geometry: { ...first.geometry, x: first.geometry.x + offset } };
        return { perform: () => { setPins([moved, ...rest]); }, restore: () => { setPins(pins); } };
      }
    }
  }

  const sampler: AsyncSampler = {
    async measureSample(cls: InteractionClass): Promise<number> {
      const interaction = interactionFor(cls);
      const before = probe.snapshot();
      const started = performance.now();
      interaction.perform();
      lastWork = performance.now() - started;
      await twoFrames();
      const elapsed = performance.now() - started;
      lastDelta = diffFrameCounters(before, probe.snapshot());
      interaction.restore();
      return elapsed;
    },
  };

  function createSurface(container: HTMLElement): MapSurface {
    const next = createLeafletMapSurface(container, {
      createMapper: () => probe.countSettles(createCoordMapper()),
    });
    probe.countMoveEnds(next.leaflet);
    surface = next;
    return next;
  }

  return {
    async prepare({ campaign, rasterPngBase64 }: BenchPrepareInput): Promise<BenchPrepared> {
      const map: CampaignMap | undefined = campaign.maps[0];
      if (map === undefined) throw new Error('F2 campaign has no Map');
      const pins = campaign.markers.filter((marker) => marker.mapId === map.id);
      const bytes = decodeBase64(rasterPngBase64);
      const rasterSource: RasterSource = createFullImageRasterSource({
        readAsset: () => {
          probe.countRasterRead();
          return Promise.resolve({ mediaType: 'image/png', bytes });
        },
      });
      mounted = { mapId: map.id, pins };

      const rootElement = document.getElementById('root');
      if (rootElement === null) throw new Error('bench page is missing #root');
      const root: Root = createRoot(rootElement);
      root.render(
        <div className="app-shell">
          <main className="workspace">
            <MapViewport
              rasterSource={rasterSource}
              map={map}
              markers={pins}
              basePath={BENCH_BASE_PATH}
              createSurface={createSurface}
            />
          </main>
        </div>,
      );
      await waitForRasterDecoded();

      const container = document.querySelector<HTMLElement>('.map-surface-canvas');
      return {
        leafletVersion,
        pinCount: pins.length,
        containerWidth: container?.clientWidth ?? 0,
        containerHeight: container?.clientHeight ?? 0,
        reactCommitsSeen: reactCommits.count,
        probeBlindSpots: probe.blindSpots(requireSurface().leaflet),
      };
    },

    async run(protocol: ProtocolConfig): Promise<BenchRunResult> {
      requireMounted();
      const frameCounters = perClass(() => emptyFrameCounters());
      const frameWork = perClass<number[]>(() => []);
      const samples = await runHarnessAsync(sampler, {
        protocol,
        // Only measured samples reach here; warm-up deltas are dropped with the sample.
        onSample: (cls) => {
          frameCounters[cls] = sumFrameCounters(frameCounters[cls], lastDelta);
          frameWork[cls].push(lastWork);
        },
      });
      return { samples, frameWork, frameCounters };
    },
  };
}

window.__PP_BENCH__ = createBenchApi(createFrameProbe());
