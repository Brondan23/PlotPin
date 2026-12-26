/**
 * Pin icon geometry (Viewport Seam).
 *
 * One source of truth for the four Pin shapes, shared by the canvas renderer
 * and the SVG glyphs in `ui/`, so a Pin on the Map and the same Pin in a list
 * never drift apart. Icons live in a 24×24 design box; each shape names the
 * point that sits on the Pin's map position (the tip), so a flag's pole, an
 * exclamation mark's foot, a figure's base and a keyhole's stem all mark the
 * same spot on the Map.
 */
import type { MarkerCategory } from '../domain/campaign.js';

/** Design box every Pin icon is authored in. */
export const PIN_ICON_BOX = 24;

/** One path command in the 24×24 design box. */
export type PinIconCommand =
  | { readonly kind: 'move'; readonly x: number; readonly y: number }
  | { readonly kind: 'line'; readonly x: number; readonly y: number }
  | {
      readonly kind: 'curve';
      readonly x1: number;
      readonly y1: number;
      readonly x2: number;
      readonly y2: number;
      readonly x: number;
      readonly y: number;
    }
  | { readonly kind: 'circle'; readonly cx: number; readonly cy: number; readonly r: number }
  | { readonly kind: 'close' };

export interface PinIconShape {
  /** The silhouette, filled for player-visible Pins and outlined for hidden ones. */
  readonly commands: readonly PinIconCommand[];
  /** Design-box point that sits on the Pin's map position. */
  readonly anchor: { readonly x: number; readonly y: number };
}

const LOCATION_FLAG: PinIconShape = {
  anchor: { x: 8, y: 24 },
  commands: [
    { kind: 'move', x: 7, y: 2 },
    { kind: 'line', x: 9, y: 2 },
    { kind: 'line', x: 9, y: 24 },
    { kind: 'line', x: 7, y: 24 },
    { kind: 'close' },
    { kind: 'move', x: 9, y: 3 },
    { kind: 'line', x: 20, y: 6.5 },
    { kind: 'line', x: 9, y: 10 },
    { kind: 'close' },
  ],
};

const QUEST_EXCLAMATION: PinIconShape = {
  anchor: { x: 12, y: 24 },
  commands: [
    { kind: 'move', x: 9.8, y: 2 },
    { kind: 'line', x: 14.2, y: 2 },
    { kind: 'line', x: 13.4, y: 15 },
    { kind: 'line', x: 10.6, y: 15 },
    { kind: 'close' },
    { kind: 'circle', cx: 12, cy: 20.2, r: 2.4 },
  ],
};

const NPC_FIGURE: PinIconShape = {
  anchor: { x: 12, y: 24 },
  commands: [
    { kind: 'circle', cx: 12, cy: 7, r: 4.2 },
    { kind: 'move', x: 4, y: 24 },
    { kind: 'curve', x1: 4, y1: 17.5, x2: 8, y2: 14.2, x: 12, y: 14.2 },
    { kind: 'curve', x1: 16, y1: 14.2, x2: 20, y2: 17.5, x: 20, y: 24 },
    { kind: 'close' },
  ],
};

const SECRET_KEYHOLE: PinIconShape = {
  anchor: { x: 12, y: 24 },
  commands: [
    { kind: 'circle', cx: 12, cy: 8, r: 5 },
    { kind: 'move', x: 9, y: 12.2 },
    { kind: 'line', x: 15, y: 12.2 },
    { kind: 'line', x: 16.6, y: 24 },
    { kind: 'line', x: 7.4, y: 24 },
    { kind: 'close' },
  ],
};

const ICONS: Readonly<Record<MarkerCategory, PinIconShape>> = {
  location: LOCATION_FLAG,
  npc: NPC_FIGURE,
  quest: QUEST_EXCLAMATION,
  note: SECRET_KEYHOLE,
};

/** The icon that represents one Pin type. */
export function pinIconFor(category: MarkerCategory): PinIconShape {
  return ICONS[category];
}

/** SVG path data for one icon, so `ui/` renders exactly what the canvas draws. */
export function pinIconPath(shape: PinIconShape): string {
  return shape.commands
    .map((command) => {
      switch (command.kind) {
        case 'move':
          return `M${String(command.x)} ${String(command.y)}`;
        case 'line':
          return `L${String(command.x)} ${String(command.y)}`;
        case 'curve':
          return `C${String(command.x1)} ${String(command.y1)} ${String(command.x2)} ${String(command.y2)} ${String(command.x)} ${String(command.y)}`;
        case 'circle': {
          const { cx, cy, r } = command;
          return `M${String(cx - r)} ${String(cy)}a${String(r)} ${String(r)} 0 1 0 ${String(2 * r)} 0a${String(r)} ${String(r)} 0 1 0 ${String(-2 * r)} 0Z`;
        }
        case 'close':
          return 'Z';
      }
    })
    .join('');
}

/** The first canvas point `tracePinIcon` moves to; tests align on it. */
export function pinIconFirstPoint(
  shape: PinIconShape,
  scale: number,
  originX: number,
  originY: number,
): readonly [number, number] {
  const first = shape.commands[0];
  if (first === undefined) throw new Error('icon has no commands');
  if (first.kind === 'move') return [originX + first.x * scale, originY + first.y * scale];
  if (first.kind === 'circle') {
    return [originX + (first.cx - first.r) * scale, originY + first.cy * scale];
  }
  throw new Error('an icon must start with a move or a circle');
}

/**
 * Trace one icon into a canvas path at `scale` from the design box, with the
 * design-box origin placed at (`originX`, `originY`).
 */
export function tracePinIcon(
  context: CanvasRenderingContext2D,
  shape: PinIconShape,
  scale: number,
  originX: number,
  originY: number,
): void {
  context.beginPath();
  for (const command of shape.commands) {
    switch (command.kind) {
      case 'move':
        context.moveTo(originX + command.x * scale, originY + command.y * scale);
        break;
      case 'line':
        context.lineTo(originX + command.x * scale, originY + command.y * scale);
        break;
      case 'curve':
        context.bezierCurveTo(
          originX + command.x1 * scale,
          originY + command.y1 * scale,
          originX + command.x2 * scale,
          originY + command.y2 * scale,
          originX + command.x * scale,
          originY + command.y * scale,
        );
        break;
      case 'circle': {
        const cx = originX + command.cx * scale;
        const cy = originY + command.cy * scale;
        const r = command.r * scale;
        context.moveTo(cx - r, cy);
        context.arc(cx, cy, r, 0, 2 * Math.PI);
        context.closePath();
        break;
      }
      case 'close':
        context.closePath();
        break;
    }
  }
}
