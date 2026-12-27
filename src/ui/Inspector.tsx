/**
 * Inspector (pp-00048): echoes the selected Pin, offers direct Pin property
 * editing and Event Links navigation, lists the Map's Pins when nothing is
 * selected, and hosts the Pin's panel workspace (pp-00021).
 */
import {
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactElement,
} from 'react';
import {
  useAppStore,
  type CampaignDoc,
  type JournalLink,
  type Marker,
  type MarkerCategory,
  type PanelAssetPort,
} from '../store/index.js';
import {
  CategoryIcon,
  IconCheck,
  IconChevronLeft,
  IconClose,
  IconEdit,
  IconEye,
  IconEyeOff,
  IconLink,
  IconMap,
  IconSearch,
  PinGlyph,
} from './icons.js';
import { PanelWorkspace, type OpenPanelRequest } from './panels/PanelWorkspace.js';
import {
  categoryLabel,
  pinDetails,
  pinVisibilityLabel,
  pinVisitedLabel,
} from './pinLabels.js';

const CATEGORIES: readonly MarkerCategory[] = ['location', 'npc', 'quest', 'note'];
const NO_PINS: readonly Marker[] = [];
const NO_LINKS: readonly JournalLink[] = [];

export interface InspectorProps {
  readonly pin: Marker | null;
  readonly assetPort: PanelAssetPort;
  readonly focusToken?: number;
  readonly openPanelRequest?: OpenPanelRequest | null;
  /** Jump to another Pin (switching Maps if needed) from a directory row or Event Link. */
  readonly onNavigateToPin?: (pin: Marker) => void;
}

function mapNameFor(campaign: CampaignDoc | null, mapId: string): string {
  return campaign?.maps.find((map) => map.id === mapId)?.name ?? 'Map';
}

/** The selected Pin's title with an inline rename editor opened by its edit button. */
function PinTitle({ pin }: { readonly pin: Marker }): ReactElement {
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(pin.name);
  const trimmedName = draftName.trim();

  useEffect(() => {
    setEditing(false);
    setDraftName(pin.name);
  }, [pin.id, pin.name]);

  const startEditing = (): void => {
    setDraftName(pin.name);
    setEditing(true);
  };

  const commit = (): void => {
    if (trimmedName === '') return;
    if (trimmedName !== pin.name) {
      useAppStore.getState().dispatch({
        type: 'updatePin',
        pinId: pin.id,
        patch: { name: trimmedName },
      });
    }
    setEditing(false);
  };

  const cancel = (): void => {
    setDraftName(pin.name);
    setEditing(false);
  };

  const onInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'Enter') {
      event.preventDefault();
      commit();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
  };

  if (editing) {
    return (
      <div className="inspector-pin-name-editor">
        <input
          type="text"
          className="inspector-pin-name-input"
          aria-label="Pin name"
          value={draftName}
          autoFocus
          onFocus={(event) => {
            event.currentTarget.select();
          }}
          onChange={(event) => {
            setDraftName(event.target.value);
          }}
          onKeyDown={onInputKeyDown}
        />
        <button
          type="button"
          className="inspector-pin-name-action"
          aria-label="Save Pin name"
          title="Save Pin name"
          disabled={trimmedName === ''}
          onClick={commit}
        >
          <IconCheck size={13} />
        </button>
        <button
          type="button"
          className="inspector-pin-name-action"
          aria-label="Cancel Pin name edit"
          title="Cancel"
          onClick={cancel}
        >
          <IconClose size={13} />
        </button>
      </div>
    );
  }

  return (
    <div className="inspector-pin-title-row">
      <h3 className="inspector-pin-name">{pin.name}</h3>
      <button
        type="button"
        className="inspector-pin-edit-btn"
        aria-label="Edit Pin name"
        title="Edit Pin name"
        onClick={startEditing}
      >
        <IconEdit size={13} />
      </button>
    </div>
  );
}

export function Inspector({
  pin,
  assetPort,
  focusToken = 0,
  openPanelRequest = null,
  onNavigateToPin,
}: InspectorProps): ReactElement {
  const campaign = useAppStore((state) => state.campaign);
  const activeMapId = useAppStore((state) => state.ui.activeMapId);
  const [pinFilter, setPinFilter] = useState('');
  const activeMap = campaign?.maps.find((map) => map.id === activeMapId) ?? null;

  useEffect(() => {
    setPinFilter('');
  }, [activeMapId]);
  const activeMapPins = useMemo(
    () =>
      campaign === null || activeMapId === null
        ? NO_PINS
        : campaign.markers.filter((marker) => marker.mapId === activeMapId),
    [campaign, activeMapId],
  );
  const filteredPins = useMemo(() => {
    const needle = pinFilter.trim().toLowerCase();
    if (needle === '') return activeMapPins;
    return activeMapPins.filter((candidate) => {
      const haystack = `${candidate.name} ${categoryLabel(candidate.category)}`.toLowerCase();
      return haystack.includes(needle);
    });
  }, [activeMapPins, pinFilter]);

  const navigateToPin = (target: Marker): void => {
    if (onNavigateToPin !== undefined) {
      onNavigateToPin(target);
    } else {
      useAppStore.getState().selectPin(target.id);
    }
  };

  if (pin === null) {
    return (
      <>
        <div className="inspector-header-row">
          <h2 className="inspector-title">Inspector</h2>
          {activeMap !== null ? (
            <span className="inspector-map-chip" title={activeMap.name}>
              <IconMap size={12} />
              <span>{activeMap.name}</span>
            </span>
          ) : null}
        </div>

        <p className="surface-hint inspector-empty-hint">Pin details will appear here.</p>

        <section className="inspector-section pin-directory" aria-label="Pin Directory">
          <div className="inspector-section-head">
            <h3 className="inspector-section-title">Pin Directory</h3>
            <span className="inspector-count-pill">
              {activeMapPins.length} {activeMapPins.length === 1 ? 'Pin' : 'Pins'}
            </span>
          </div>

          <label className="search-field">
            <IconSearch size={14} />
            <input
              type="search"
              className="search-field-input"
              aria-label="Filter Pins"
              placeholder="Filter Pins by name or category…"
              value={pinFilter}
              onChange={(event) => {
                setPinFilter(event.target.value);
              }}
            />
          </label>

          <ul className="pin-type-legend" aria-label="Pin types">
            {CATEGORIES.map((category) => (
              <li key={category}>
                <CategoryIcon category={category} size={13} />
                <span>{categoryLabel(category)}</span>
              </li>
            ))}
          </ul>

          {filteredPins.length === 0 ? (
            <div className="directory-empty">
              <span className="directory-empty-mark" aria-hidden="true">
                <PinGlyph category="location" playerVisible={false} size={22} />
              </span>
              <p>
                {activeMapPins.length === 0
                  ? 'No Pins on this Map yet.'
                  : `No Pins match “${pinFilter.trim()}”.`}
              </p>
              <span className="directory-empty-hint">
                {activeMapPins.length === 0
                  ? 'Double-click the Map, or use Add Pin above.'
                  : 'Try another name or category.'}
              </span>
            </div>
          ) : (
            <ul className="pin-directory-list">
              {filteredPins.map((candidate) => (
                <li key={candidate.id}>
                  <button
                    type="button"
                    className="pin-directory-row"
                    aria-label={`Select ${candidate.name}`}
                    onClick={() => {
                      navigateToPin(candidate);
                    }}
                  >
                    <PinGlyph
                      category={candidate.category}
                      playerVisible={candidate.playerVisible}
                      size={20}
                    />
                    <span className="pin-directory-main">
                      <span className="pin-directory-name">{candidate.name}</span>
                      <span className="pin-directory-meta">
                        <CategoryIcon category={candidate.category} size={11} />
                        <span>{categoryLabel(candidate.category)}</span>
                        <span className="pin-directory-sep" aria-hidden="true">
                          ·
                        </span>
                        <span>{pinVisibilityLabel(candidate)}</span>
                      </span>
                    </span>
                    <span className="pin-directory-tag">
                      {pinVisitedLabel(candidate) === 'Visited' ? 'Visited' : 'Unvisited'}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>
    );
  }

  const isVisible = pin.playerVisible === true;
  const links = campaign?.journalLinks.filter(
    (link) => link.fromId === pin.id || link.toId === pin.id,
  ) ?? NO_LINKS;

  return (
    <>
      <header className="inspector-pin-header">
        <div className="inspector-header-row">
          <div className="inspector-heading-group">
            <button
              type="button"
              className="inspector-back-btn"
              aria-label="Back to Pin Directory"
              title="Back to Pin Directory"
              onClick={() => {
                useAppStore.getState().selectPin(null);
              }}
            >
              <IconChevronLeft size={15} />
            </button>
            <h2 className="inspector-title">Inspector</h2>
          </div>
          <span className="inspector-map-chip" title={mapNameFor(campaign, pin.mapId)}>
            <IconMap size={12} />
            <span>{mapNameFor(campaign, pin.mapId)}</span>
          </span>
        </div>

        <div className="inspector-pin-identity">
          <span className="inspector-pin-glyph">
            <PinGlyph
              category={pin.category}
              playerVisible={pin.playerVisible}
              size={30}
            />
          </span>
          <div className="inspector-pin-heading">
            <PinTitle key={pin.id} pin={pin} />
            <p className="surface-hint pin-details-line">{pinDetails(pin)}</p>
          </div>
        </div>
      </header>

      <section className="inspector-section" aria-label="Pin properties">
        <div className="inspector-section-head">
          <h3 className="inspector-section-title">Properties</h3>
        </div>

        <div className="inspector-field">
          <span className="inspector-field-label">Category</span>
          <div className="category-chips" role="group" aria-label="Pin category">
            {CATEGORIES.map((category) => {
              const active = pin.category === category;
              return (
                <button
                  key={category}
                  type="button"
                  className={`category-chip category-chip-${category}${active ? ' is-active' : ''}`}
                  aria-label={`Set category to ${categoryLabel(category)}`}
                  aria-pressed={active}
                  onClick={() => {
                    if (active) return;
                    useAppStore.getState().dispatch({
                      type: 'updatePin',
                      pinId: pin.id,
                      patch: { category },
                    });
                  }}
                >
                  <CategoryIcon category={category} size={12} />
                  <span>{categoryLabel(category)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="inspector-property-row">
          <span className="inspector-field-label">Player visibility</span>
          <button
            type="button"
            className={`visibility-toggle${isVisible ? ' is-visible' : ' is-hidden'}`}
            aria-label="Toggle player visibility"
            aria-pressed={isVisible}
            title="Hidden Pins render as outlined icons for the GM and never reach players."
            onClick={() => {
              useAppStore.getState().dispatch({
                type: 'updatePin',
                pinId: pin.id,
                patch: { playerVisible: !isVisible },
              });
            }}
          >
            {isVisible ? <IconEye size={14} /> : <IconEyeOff size={14} />}
            <span>{pinVisibilityLabel(pin)}</span>
          </button>
        </div>

        <div className="inspector-property-row">
          <span className="inspector-field-label">Visited</span>
          <span
            className={`visit-pill${pinVisitedLabel(pin) === 'Visited' ? ' is-visited' : ''}`}
          >
            {pinVisitedLabel(pin)}
          </span>
        </div>
      </section>

      <section className="inspector-section event-links-section" aria-label="Event Links">
        <div className="inspector-section-head">
          <h3 className="inspector-section-title">Event Links</h3>
          <span className="inspector-count-pill">
            {links.length} {links.length === 1 ? 'link' : 'links'}
          </span>
        </div>

        {links.length === 0 ? (
          <p className="surface-hint">No Event Links touch this Pin yet.</p>
        ) : (
          <ul className="event-link-list">
            {links.map((link) => {
              const targetId = link.fromId === pin.id ? link.toId : link.fromId;
              const targetPin = campaign?.markers.find((marker) => marker.id === targetId) ?? null;
              const targetPanel =
                targetPin === null
                  ? campaign?.panels.find((panel) => panel.id === targetId) ?? null
                  : null;
              const targetName = targetPin?.name ?? targetPanel?.title ?? 'Unknown';
              const direction = link.fromId === pin.id ? 'Leads to' : 'Linked from';
              const otherMap =
                targetPin !== null && targetPin.mapId !== pin.mapId
                  ? mapNameFor(campaign, targetPin.mapId)
                  : null;

              return (
                <li key={link.id}>
                  {targetPin === null ? (
                    <div className="event-link-row event-link-row-static">
                      <IconLink size={13} />
                      <span className="event-link-body">
                        <span className="event-link-label">{link.label}</span>
                        <span className="event-link-target">{targetName}</span>
                      </span>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="event-link-row"
                      aria-label={`Go to ${targetPin.name}`}
                      onClick={() => {
                        navigateToPin(targetPin);
                      }}
                    >
                      <PinGlyph
                        category={targetPin.category}
                        playerVisible={targetPin.playerVisible}
                        size={17}
                      />
                      <span className="event-link-body">
                        <span className="event-link-label">{link.label || 'Related'}</span>
                        <span className="event-link-target">
                          {direction} {targetPin.name}
                        </span>
                      </span>
                      {otherMap !== null ? (
                        <span className="event-link-map">{otherMap}</span>
                      ) : (
                        <span className="event-link-go" aria-hidden="true">
                          Go
                        </span>
                      )}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <PanelWorkspace
        pin={pin}
        assetPort={assetPort}
        focusToken={focusToken}
        openPanelRequest={openPanelRequest}
      />
    </>
  );
}
