/**
 * Counters for "what did a frame touch?" (pp-00049, ADR-002 frame-path discipline).
 *
 * The probe wraps the places a pan or zoom could leak work into: the store, JSON,
 * object URLs, React commits, the CoordMapper settle and Leaflet's `moveend`. It is
 * installed once per page; the bench reads snapshots and attributes the difference
 * to each interaction. Nothing here changes what the production code does.
 */
import type { Map as LeafletMap } from 'leaflet';
import { useAppStore } from '../../../src/store/index.js';
import { createCoordMapper, type CoordMapper } from '../../../src/viewport/coordMapper.js';
import {
  diffFrameCounters,
  emptyFrameCounters,
  type FrameCounterName,
  type FrameCounters,
} from '../viewportReport.js';
import { reactCommits } from './reactCommitHook.js';

export interface FrameProbe {
  /** The live counters right now. Diff two snapshots to attribute work to an interaction. */
  snapshot(): FrameCounters;
  /** Called by the bench's raster port each time it reads Map bytes. */
  countRasterRead(): void;
  /** Wraps a settled-view cache so every `settle` is counted. */
  countSettles(mapper: CoordMapper): CoordMapper;
  /** Counts Leaflet `moveend`, the one event a settled view may follow. */
  countMoveEnds(leaflet: LeafletMap): void;
  /**
   * Positive control: fires each counted event once and returns the counters that did
   * not move. Zero counts from a blind probe would look identical to a clean frame.
   * `forceCommit` must cause one synchronous React commit (e.g. a flushed re-render).
   */
  blindSpots(leaflet: LeafletMap, forceCommit: () => void): FrameCounterName[];
}

/** Counters `blindSpots` must see move. */
const PROBED_COUNTERS: readonly FrameCounterName[] = [
  'storeNotifications',
  'jsonParse',
  'jsonStringify',
  'reactCommits',
  'objectUrlsCreated',
  'rasterReads',
  'settles',
  'moveends',
  'canvasPinStrokes',
];

export function createFrameProbe(): FrameProbe {
  const live: Record<FrameCounterName, number> = { ...emptyFrameCounters() };
  const bump = (name: FrameCounterName): void => {
    live[name] += 1;
  };

  useAppStore.subscribe(() => {
    bump('storeNotifications');
  });

  // The wrappers below forward every argument and the return value unchanged; they only
  // count. They are installed once per page, before the bench runs, so every later call
  // is counted and no caller holds a reference to the originals.
  const originalParse = JSON.parse;
  JSON.parse = ((...args: Parameters<typeof JSON.parse>) => {
    bump('jsonParse');
    return originalParse(...args) as unknown;
  }) as typeof JSON.parse;

  const originalStringify = JSON.stringify;
  JSON.stringify = ((...args: Parameters<typeof JSON.stringify>) => {
    bump('jsonStringify');
    return originalStringify(...args);
  }) as typeof JSON.stringify;

  const originalCreateObjectUrl = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (object: Blob | MediaSource): string => {
    bump('objectUrlsCreated');
    return originalCreateObjectUrl(object);
  };

  // Every Pin icon paints a casing stroke and an icon line, so counting strokes
  // shows that Pins were painted; the focus frame adds two more strokes.
  const contextPrototype = CanvasRenderingContext2D.prototype;
  // The original must keep the drawing context as its receiver, so it cannot be bound
  // to the prototype; it is invoked below with `this` set to the real context.
  // eslint-disable-next-line @typescript-eslint/unbound-method -- called with an explicit receiver below
  const originalStroke = contextPrototype.stroke;
  contextPrototype.stroke = function strokeCounted(this: CanvasRenderingContext2D, path?: Path2D): void {
    bump('canvasPinStrokes');
    // `stroke()` and `stroke(path)` are separate overloads; keep the no-arg form intact.
    Reflect.apply(originalStroke, this, path === undefined ? [] : [path]);
  };

  const probe: FrameProbe = {
    snapshot(): FrameCounters {
      return { ...live, reactCommits: reactCommits.count };
    },

    countRasterRead(): void {
      bump('rasterReads');
    },

    countSettles(mapper: CoordMapper): CoordMapper {
      return {
        ...mapper,
        settle(mapId, center, zoom) {
          bump('settles');
          return mapper.settle(mapId, center, zoom);
        },
      };
    },

    countMoveEnds(leaflet: LeafletMap): void {
      leaflet.on('moveend', () => {
        bump('moveends');
      });
    },

    blindSpots(leaflet: LeafletMap, forceCommit: () => void): FrameCounterName[] {
      const before = probe.snapshot();
      JSON.parse('0');
      JSON.stringify(0);
      useAppStore.setState({});
      URL.revokeObjectURL(URL.createObjectURL(new Blob([])));
      const context = document.createElement('canvas').getContext('2d');
      context?.stroke();
      probe.countRasterRead();
      probe.countSettles(createCoordMapper()).settle('probe', [0, 0], 0);
      leaflet.fire('moveend');
      forceCommit();
      const moved = diffFrameCounters(before, probe.snapshot());
      return PROBED_COUNTERS.filter((name) => moved[name] === 0);
    },
  };
  return probe;
}
