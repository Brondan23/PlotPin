import type { Map as LeafletMap } from 'leaflet';
import RBush from 'rbush';
import type { Marker } from '../domain/campaign.js';
import { containerPointToMapPixel, mapPixelToContainerPoint } from './coordMapper.js';
import type { RasterMapRef } from './RasterSource.js';

/** Extra screen pixels around the viewport included in each draw query. */
const VIEW_PADDING = 64;
const PIN_RADIUS = 5;
const PIN_STROKE_WIDTH = 2;
const QUERY_PADDING = VIEW_PADDING + PIN_RADIUS + PIN_STROKE_WIDTH / 2;

interface IndexedMarker {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
  readonly order: number;
}

/** Canvas overlay owned by the Viewport Seam, independent of React and the store. */
export function createPinLayer(map: LeafletMap) {
  const index = new RBush<IndexedMarker>();
  let markerMapId: string | null = null;
  let markerCount = 0;
  let activeMap: RasterMapRef | null = null;
  let canvas: HTMLCanvasElement | null = null;

  function redraw(): void {
    if (activeMap === null || activeMap.id !== markerMapId || markerCount === 0) {
      if (canvas !== null) canvas.style.display = 'none';
      return;
    }
    if (canvas === null) {
      canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      Object.assign(canvas.style, {
        position: 'absolute', top: '0', left: '0', zIndex: '450', pointerEvents: 'none',
      });
      map.getContainer().appendChild(canvas);
    }
    canvas.style.display = '';
    const context = canvas.getContext('2d');
    if (context === null) return;
    const size = map.getSize();
    const ratio = window.devicePixelRatio || 1;
    const width = Math.round(size.x * ratio);
    const height = Math.round(size.y * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      canvas.style.width = `${String(size.x)}px`;
      canvas.style.height = `${String(size.y)}px`;
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, size.x, size.y);

    const topLeft = containerPointToMapPixel(map, [-QUERY_PADDING, -QUERY_PADDING], activeMap.imageHeight);
    const bottomRight = containerPointToMapPixel(
      map, [size.x + QUERY_PADDING, size.y + QUERY_PADDING], activeMap.imageHeight,
    );
    const visible = index.search({
      minX: topLeft.x, minY: topLeft.y, maxX: bottomRight.x, maxY: bottomRight.y,
    });
    context.fillStyle = '#d7a64a';
    context.strokeStyle = '#191c23';
    context.lineWidth = PIN_STROKE_WIDTH;
    visible.sort((a, b) => a.order - b.order);
    for (const marker of visible) {
      const point = mapPixelToContainerPoint(map, marker.minX, marker.minY, activeMap.imageHeight);
      context.beginPath();
      context.arc(point.x, point.y, PIN_RADIUS, 0, 2 * Math.PI);
      context.fill();
      context.stroke();
    }
  }

  map.on('move zoom resize', redraw);

  return {
    setMarkers(mapId: string | null, markers: readonly Marker[]): void {
      markerMapId = mapId;
      index.clear();
      const entries = markers.filter((marker) => marker.mapId === mapId).map((marker, order) => ({
        minX: marker.geometry.x, maxX: marker.geometry.x,
        minY: marker.geometry.y, maxY: marker.geometry.y, order,
      }));
      markerCount = entries.length;
      index.load(entries);
      redraw();
    },
    show(nextMap: RasterMapRef): void {
      activeMap = nextMap;
      redraw();
    },
    clear(): void {
      activeMap = null;
      redraw();
    },
    destroy(): void {
      map.off('move zoom resize', redraw);
      canvas?.remove();
      canvas = null;
      index.clear();
      activeMap = null;
    },
  };
}
