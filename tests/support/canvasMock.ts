/**
 * Canvas 2D test double for the Viewport Seam's Pin layer.
 *
 * Records every path step and every fill/stroke with the paint state in force,
 * so renderer tests assert what was painted (icon geometry, casing, outline)
 * without depending on a real GPU canvas.
 */
import { vi } from 'vitest';

export interface PathStep {
  readonly op: 'move' | 'line' | 'curve' | 'arc' | 'close';
  readonly args: readonly number[];
}

export interface RecordedPaint {
  readonly kind: 'fill' | 'stroke';
  readonly path: readonly PathStep[];
  readonly fillStyle: string;
  readonly strokeStyle: string;
  readonly lineWidth: number;
  readonly shadowBlur: number;
}

export interface CanvasMock {
  readonly context: CanvasRenderingContext2D;
  /** The `setTransform` spy, exposed so tests can assert the backing-store scale. */
  readonly setTransform: ReturnType<typeof vi.fn>;
  readonly paints: RecordedPaint[];
  /** Every `arc(x, y, radius, …)` call, as `[x, y, radius]`. */
  readonly arcs: Array<[number, number, number]>;
  /** Every `moveTo(x, y)` call. */
  readonly moves: Array<[number, number]>;
  /** Stroke colours in paint order. */
  readonly strokeStyles: string[];
}

export function createCanvasMock(): CanvasMock {
  const paints: RecordedPaint[] = [];
  const arcs: Array<[number, number, number]> = [];
  const moves: Array<[number, number]> = [];
  const strokeStyles: string[] = [];
  let currentPath: PathStep[] = [];
  let fillStyle = '';
  let strokeStyle = '';
  let lineWidth = 0;
  let shadowBlur = 0;

  const record = (kind: 'fill' | 'stroke'): void => {
    paints.push({ kind, path: [...currentPath], fillStyle, strokeStyle, lineWidth, shadowBlur });
  };
  const step = (op: PathStep['op'], args: readonly number[]): void => {
    currentPath.push({ op, args: [...args] });
  };

  const setTransform = vi.fn();
  const context = {
    clearRect: vi.fn(),
    setTransform,
    beginPath: vi.fn(() => {
      currentPath = [];
    }),
    moveTo: vi.fn((x: number, y: number) => {
      moves.push([x, y]);
      step('move', [x, y]);
    }),
    lineTo: vi.fn((x: number, y: number) => {
      step('line', [x, y]);
    }),
    bezierCurveTo: vi.fn((...args: number[]) => {
      step('curve', args);
    }),
    arc: vi.fn((x: number, y: number, radius: number, start: number, end: number) => {
      arcs.push([x, y, radius]);
      step('arc', [x, y, radius, start, end]);
    }),
    closePath: vi.fn(() => {
      step('close', []);
    }),
    fill: vi.fn(() => {
      record('fill');
    }),
    stroke: vi.fn(() => {
      strokeStyles.push(strokeStyle);
      record('stroke');
    }),
    get fillStyle() {
      return fillStyle;
    },
    set fillStyle(value: string) {
      fillStyle = value;
    },
    get strokeStyle() {
      return strokeStyle;
    },
    set strokeStyle(value: string) {
      strokeStyle = value;
    },
    get lineWidth() {
      return lineWidth;
    },
    set lineWidth(value: number) {
      lineWidth = value;
    },
    get shadowBlur() {
      return shadowBlur;
    },
    set shadowBlur(value: number) {
      shadowBlur = value;
    },
    shadowColor: '',
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    lineJoin: 'round',
    lineCap: 'round',
  };

  return {
    context: context as unknown as CanvasRenderingContext2D,
    setTransform,
    paints,
    arcs,
    moves,
    strokeStyles,
  };
}
