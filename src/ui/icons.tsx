/**
 * Bespoke cartographic & authoring icons for PlotPin.
 *
 * Every icon is local-first inline SVG (`aria-hidden="true"`, zero network,
 * zero text children so button accessible names stay clean). `PinRingGlyph`
 * renders a miniature of the frozen double-ring Pin recipe (`pinVisualFor`) so
 * UI lists, chips, menus and legends share one visual vocabulary with the canvas.
 */
import type { ReactElement, SVGProps } from 'react';
import type { MarkerCategory } from '../store/index.js';
import { pinVisualFor } from '../viewport/pinTokens.js';

type IconProps = SVGProps<SVGSVGElement> & {
  readonly size?: number;
};

function Svg({
  size = 16,
  className,
  children,
  ...rest
}: IconProps): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.55"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className === undefined ? 'pp-icon' : `pp-icon ${className}`}
      {...rest}
    >
      {children}
    </svg>
  );
}

/** Brand emblem: a cartographer's waypoint pin enclosing a four-point compass diamond. */
export function IconCompassPin({ size = 18, ...props }: IconProps): ReactElement {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      focusable="false"
      className="pp-icon pp-icon-brand"
      {...props}
    >
      <path
        d="M10 2.2C6.45 2.2 3.6 5.02 3.6 8.52C3.6 12.95 10 17.8 10 17.8C10 17.8 16.4 12.95 16.4 8.52C16.4 5.02 13.55 2.2 10 2.2Z"
        fill="rgba(109, 74, 255, 0.22)"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M10 5.4L12.6 8.5L10 11.6L7.4 8.5L10 5.4Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** Miniature double-ring Pin glyph matching the canvas renderer (`pinVisualFor`). */
export function PinRingGlyph({
  category,
  playerVisible,
  size = 16,
  className,
}: {
  readonly category: MarkerCategory;
  readonly playerVisible?: boolean | undefined;
  readonly size?: number;
  readonly className?: string;
}): ReactElement {
  const recipe = pinVisualFor({ category, playerVisible });
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-hidden="true"
      focusable="false"
      className={className === undefined ? 'pp-pin-glyph' : `pp-pin-glyph ${className}`}
    >
      <circle
        cx="16"
        cy="16"
        r={recipe.haloRingRadius}
        fill="none"
        stroke={recipe.haloRing}
        strokeWidth={recipe.haloRingWidth}
      />
      <circle
        cx="16"
        cy="16"
        r={recipe.outerRingRadius}
        fill="none"
        stroke={recipe.outerRing}
        strokeWidth={recipe.outerRingWidth}
      />
      <circle cx="16" cy="16" r={recipe.coreRadius} fill={recipe.coreFill} />
    </svg>
  );
}

/** Location: citadel watchtower. */
export function IconLocation(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3.5 13.5H12.5" />
      <path d="M5 13.5V5.5L6.5 4V2.8H9.5V4L11 5.5V13.5" />
      <path d="M7.2 13.5V10.5H8.8V13.5" />
    </Svg>
  );
}

/** NPC: character silhouette with heraldic collar. */
export function IconNpc(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <circle cx="8" cy="5.2" r="2.4" />
      <path d="M3.4 13.4C3.9 10.7 5.7 9.4 8 9.4C10.3 9.4 12.1 10.7 12.6 13.4" />
    </Svg>
  );
}

/** Quest: four-point compass star. */
export function IconQuest(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M8 2L9.65 6.35L14 8L9.65 9.65L8 14L6.35 9.65L2 8L6.35 6.35L8 2Z" />
    </Svg>
  );
}

/** Note: field chronicle page with folded corner. */
export function IconNote(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M4 2.5H10L12.5 5V13.5H4V2.5Z" />
      <path d="M9.8 2.6V5.2H12.4" />
      <path d="M6 8H10.2" />
      <path d="M6 10.5H9" />
    </Svg>
  );
}

/** Dispatches the category's emblem icon. */
export function CategoryIcon({
  category,
  size = 14,
}: {
  readonly category: MarkerCategory;
  readonly size?: number;
}): ReactElement {
  switch (category) {
    case 'location':
      return <IconLocation size={size} />;
    case 'npc':
      return <IconNpc size={size} />;
    case 'quest':
      return <IconQuest size={size} />;
    case 'note':
      return <IconNote size={size} />;
  }
}

/** Folded fantasy map chart. */
export function IconMap(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.2 4.2L6 2.6L10 4.2L13.8 2.6V11.8L10 13.4L6 11.8L2.2 13.4V4.2Z" />
      <path d="M6 2.6V11.8" />
      <path d="M10 4.2V13.4" />
    </Svg>
  );
}

export function IconPlus(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M8 3.2V12.8" />
      <path d="M3.2 8H12.8" />
    </Svg>
  );
}

export function IconMinus(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3.5 8H12.5" />
    </Svg>
  );
}

export function IconSearch(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <circle cx="7.2" cy="7.2" r="4.2" />
      <path d="M10.4 10.4L13.6 13.6" />
    </Svg>
  );
}

export function IconUndo(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M5.5 4.2L2.8 6.9L5.5 9.6" />
      <path d="M3 6.9H9.4C11.5 6.9 13.1 8.5 13.1 10.5C13.1 12.1 12 13.3 10.2 13.5" />
    </Svg>
  );
}

export function IconRedo(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M10.5 4.2L13.2 6.9L10.5 9.6" />
      <path d="M13 6.9H6.6C4.5 6.9 2.9 8.5 2.9 10.5C2.9 12.1 4 13.3 5.8 13.5" />
    </Svg>
  );
}

export function IconMenuDots(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <circle cx="3.5" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="8" cy="8" r="1" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="8" r="1" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconFolder(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.2 4.2C2.2 3.65 2.65 3.2 3.2 3.2H6.1L7.5 4.8H12.8C13.35 4.8 13.8 5.25 13.8 5.8V11.8C13.8 12.35 13.35 12.8 12.8 12.8H3.2C2.65 12.8 2.2 12.35 2.2 11.8V4.2Z" />
    </Svg>
  );
}

export function IconFolderOpen(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.2 4.5C2.2 3.95 2.65 3.5 3.2 3.5H6.1L7.5 5H12.8C13.35 5 13.8 5.45 13.8 6V11.8C13.8 12.45 13.3 13 12.6 13H3.4C2.74 13 2.2 12.45 2.2 11.8V4.5Z" />
    </Svg>
  );
}

export function IconArrowUp(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M8 12.8V3.4" />
      <path d="M4.2 7.2L8 3.4L11.8 7.2" />
    </Svg>
  );
}

export function IconRefresh(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M13 8A5 5 0 1 1 11.4 4.3" />
      <path d="M11.8 2.3V4.8H9.3" />
    </Svg>
  );
}

export function IconChevronRight(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M6.2 4L10.2 8L6.2 12" />
    </Svg>
  );
}

export function IconSave(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3.2 2.8H11L13.2 5V12.8C13.2 13.15 12.95 13.4 12.6 13.4H3.4C3.05 13.4 2.8 13.15 2.8 12.8V3.4C2.8 3.05 3.05 2.8 3.2 2.8Z" />
      <path d="M5.4 2.8V6H10.2V2.8" />
      <path d="M5.2 13.4V9.4H10.8V13.4" />
    </Svg>
  );
}

export function IconKeyboard(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="2" y="4" width="12" height="8" rx="1.5" />
      <path d="M4.5 6.8H5.2" />
      <path d="M7.6 6.8H8.4" />
      <path d="M10.8 6.8H11.5" />
      <path d="M5.2 9.6H10.8" />
    </Svg>
  );
}

export function IconLogOut(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M6.2 2.8H3.6C3.05 2.8 2.6 3.25 2.6 3.8V12.2C2.6 12.75 3.05 13.2 3.6 13.2H6.2" />
      <path d="M10.4 5.2L13.4 8L10.4 10.8" />
      <path d="M6.4 8H13.2" />
    </Svg>
  );
}

export function IconEye(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M1.8 8C3.2 5.1 5.4 3.8 8 3.8C10.6 3.8 12.8 5.1 14.2 8C12.8 10.9 10.6 12.2 8 12.2C5.4 12.2 3.2 10.9 1.8 8Z" />
      <circle cx="8" cy="8" r="1.9" />
    </Svg>
  );
}

export function IconEyeOff(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.4 2.4L13.6 13.6" />
      <path d="M6.6 4C7.05 3.87 7.52 3.8 8 3.8C10.6 3.8 12.8 5.1 14.2 8C13.62 9.2 12.88 10.14 12 10.84" />
      <path d="M4.2 5.3C3.28 6 2.48 6.9 1.8 8C3.2 10.9 5.4 12.2 8 12.2C8.92 12.2 9.78 12.03 10.56 11.7" />
    </Svg>
  );
}

export function IconEdit(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M10.8 2.8L13.2 5.2L6 12.4L3 13L3.6 10L10.8 2.8Z" />
    </Svg>
  );
}

export function IconTrash(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3 4.5H13" />
      <path d="M6.2 4.5V3C6.2 2.7 6.45 2.5 6.75 2.5H9.25C9.55 2.5 9.8 2.7 9.8 3V4.5" />
      <path d="M4.4 4.5L5 12.8C5.03 13.2 5.35 13.5 5.75 13.5H10.25C10.65 13.5 10.97 13.2 11 12.8L11.6 4.5" />
    </Svg>
  );
}

export function IconPanelDoc(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="3" y="2.4" width="10" height="11.2" rx="1.4" />
      <path d="M5.5 5.6H10.5" />
      <path d="M5.5 8.2H10.5" />
      <path d="M5.5 10.8H8.4" />
    </Svg>
  );
}

export function IconLink(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M6.6 9.4L9.4 6.6" />
      <path d="M5.6 7.2L4.2 8.6C3.2 9.6 3.2 11.2 4.2 12.2C5.2 13.2 6.8 13.2 7.8 12.2L9.2 10.8" />
      <path d="M10.4 8.8L11.8 7.4C12.8 6.4 12.8 4.8 11.8 3.8C10.8 2.8 9.2 2.8 8.2 3.8L6.8 5.2" />
    </Svg>
  );
}

export function IconImage(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="2.4" y="3" width="11.2" height="10" rx="1.4" />
      <circle cx="5.8" cy="6.2" r="1.1" />
      <path d="M3 11.8L6.8 8.4L9.4 10.6L11.2 9.2L13.2 11.4" />
    </Svg>
  );
}

export function IconCrosshair(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <circle cx="8" cy="8" r="4.6" />
      <path d="M8 1.8V4.2" />
      <path d="M8 11.8V14.2" />
      <path d="M1.8 8H4.2" />
      <path d="M11.8 8H14.2" />
    </Svg>
  );
}

export function IconFitView(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M2.6 5.6V2.6H5.6" />
      <path d="M10.4 2.6H13.4V5.6" />
      <path d="M13.4 10.4V13.4H10.4" />
      <path d="M5.6 13.4H2.6V10.4" />
    </Svg>
  );
}

export function IconPanelRight(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.5" />
      <path d="M9.8 2.8V13.2" />
    </Svg>
  );
}

export function IconChevronLeft(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M9.8 4L5.8 8L9.8 12" />
    </Svg>
  );
}

export function IconChevronDown(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M4.2 6.2L8 10L11.8 6.2" />
    </Svg>
  );
}

export function IconCheck(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M3.2 8.4L6.4 11.6L12.8 4.6" />
    </Svg>
  );
}

export function IconAlert(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M8 2.4L14 13H2L8 2.4Z" />
      <path d="M8 6.5V9.3" />
      <circle cx="8" cy="11.3" r="0.6" fill="currentColor" stroke="none" />
    </Svg>
  );
}

export function IconClose(props: IconProps): ReactElement {
  return (
    <Svg {...props}>
      <path d="M4.2 4.2L11.8 11.8" />
      <path d="M11.8 4.2L4.2 11.8" />
    </Svg>
  );
}
