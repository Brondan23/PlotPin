/**
 * Validator binding for `schemas/campaign.schema.v1.json` (FROZEN 2026-11-30, pp-00004).
 *
 * Tech Spec v1.1 §4.2/§4.3, rule S6: JSON Schema validation on load AND on
 * write. This module is the single binding both sides import — the domain
 * loader (`load.ts`, pp-00011) here, and the writer path (Rust re-validates
 * in addition, never instead; INV-2 defense in depth).
 *
 * Two levels, mirroring the load pipeline (§4.3):
 *   1. structural — JSON Schema grammar (`validateAgainstSchema`)
 *   2. integrity — referential checks, S3 (`checkReferentialIntegrity`)
 *
 * S3: orphans are *reported*, never silently dropped or repaired. Surfacing
 * them (Recovery Mode, `campaign.recovery-report.md`) is the loader's job;
 * this binding only produces the evidence.
 *
 * S7 fail-safe: this binding never materializes a `playerVisible` default —
 * an absent field stays absent. Readers use `isPlayerVisible()` from
 * `./campaign.js`, which treats absent as `false` (hidden, never leaked).
 *
 * Domain-pure (AGENTS.md): imports only the frozen schema artifact, Ajv,
 * and domain types. No `any` (repo rule for `domain/`).
 */
import type { ErrorObject } from 'ajv';
import Ajv2020 from 'ajv/dist/2020.js';
import campaignSchema from '../../schemas/campaign.schema.v1.json';
import type { CampaignDoc } from './campaign.js';

/** A single validation failure — structural (S6) or referential (S3). */
export interface ValidationIssue {
  /** JSON-pointer-style path to the offending value, e.g. `/markers/3/geometry`. Empty = document root. */
  readonly path: string;
  /**
   * Rule id: `parse:json` for JSON parse failures, `schema:<keyword>` for
   * structural, `integrity:<rule>` for referential.
   */
  readonly rule: string;
  /** Readable message. Centralization into the DE/EN string catalog is deferred with DD-2. */
  readonly message: string;
}

/** Referential rules (S3). Loader-side quarantine/reporting keys off these ids. */
export type IntegrityRule =
  | 'duplicate-id'
  | 'orphan-marker-map'
  | 'orphan-marker-panel'
  | 'orphan-link-endpoint'
  | 'orphan-route-map'
  | 'orphan-party-map';

/** Rule ids on integrity issues are always `integrity:`-prefixed. */
export type IntegrityIssueRule = `integrity:${IntegrityRule}`;

/**
 * How the loader must treat an integrity finding. Mirrors the Rust core's
 * `IntegritySeverity` exactly (same rule names, same classification) so the two
 * S3 implementations cannot drift silently:
 * - `duplicate-id` and a party position naming a missing Map are `hard` — the
 *   document cannot hydrate coherently;
 * - every other orphan is `quarantine` — drop the reference, report it, continue.
 */
export type IntegritySeverity = 'quarantine' | 'hard';

export interface IntegrityIssue extends ValidationIssue {
  readonly rule: IntegrityIssueRule;
  readonly severity: IntegritySeverity;
}

export type CampaignValidation =
  | { readonly kind: 'valid'; readonly doc: CampaignDoc }
  | { readonly kind: 'invalid'; readonly issues: readonly ValidationIssue[] };

const ajv = new Ajv2020({ strict: true });
const validateSchema = ajv.compile(campaignSchema);

/**
 * Ajv error with `params` typed non-`any` (repo rule: zero `any` in `domain/`).
 * Ajv's own default is `Record<string, any>`.
 */
type SchemaError = ErrorObject<string, Record<string, unknown>>;

function schemaIssue(path: string, keyword: string, message: string): ValidationIssue {
  return { path, rule: `schema:${keyword}`, message };
}

function integrityIssue(
  path: string,
  rule: IntegrityRule,
  message: string,
  severity: IntegritySeverity = 'quarantine',
): IntegrityIssue {
  return { path, rule: `integrity:${rule}`, message, severity };
}

function stringParam(error: SchemaError, key: string): string | undefined {
  const value = error.params[key];
  return typeof value === 'string' ? value : undefined;
}

/** Render a JSON value for a readable validation message. */
function formatValue(value: unknown): string {
  // `JSON.stringify(undefined)` returns `undefined` at runtime despite its
  // `string` type, so guard it explicitly instead of trusting the lib type.
  return value === undefined ? 'undefined' : JSON.stringify(value);
}

/** Human-readable message for an Ajv error; falls back to Ajv's own wording. */
function readableMessage(error: SchemaError): string {
  const fallback = error.message ?? 'fails schema validation';
  switch (error.keyword) {
    case 'required': {
      const missing = stringParam(error, 'missingProperty');
      return missing === undefined ? fallback : `missing required field "${missing}"`;
    }
    case 'enum': {
      const allowed = error.params['allowedValues'];
      if (Array.isArray(allowed)) {
        const names = allowed.filter((v): v is string => typeof v === 'string');
        if (names.length > 0) return `must be one of: ${names.join(' | ')}`;
      }
      return fallback;
    }
    case 'const': {
      if (error.instancePath === '/schemaVersion') {
        return `unsupported schemaVersion ${formatValue(error.data)}; this build reads campaign.json v1`;
      }
      return `must equal ${formatValue(error.params['allowedValue'])}`;
    }
    case 'type': {
      const expected = error.params['type'];
      return typeof expected === 'string' ? `must be a ${expected}` : fallback;
    }
    case 'oneOf':
      return error.instancePath.endsWith('/geometry')
        ? 'must be a point geometry: { "type": "point", "x": number, "y": number }'
        : 'does not match any allowed shape';
    case 'minItems': {
      const limit = error.params['limit'];
      return typeof limit === 'number'
        ? `must contain at least ${String(limit)} items`
        : fallback;
    }
    default:
      return fallback;
  }
}

/** Level 1 — structural: the frozen JSON Schema grammar (S1, S2, S4–S7). */
export function validateAgainstSchema(json: unknown): readonly ValidationIssue[] {
  if (typeof json !== 'object' || json === null || Array.isArray(json)) {
    return [schemaIssue('', 'type', 'campaign.json must contain a single JSON object at the top level')];
  }
  if (validateSchema(json)) return [];
  const errors = validateSchema.errors ?? [];
  return errors.map((error) => schemaIssue(error.instancePath, error.keyword, readableMessage(error)));
}

/**
 * Level 2 — referential integrity (S3). Returns issues instead of throwing:
 * the loader decides quarantine/reporting; nothing is ever dropped silently.
 *
 * Deliberately NOT checked in v1: `marker.journalEntryIds` — its referential
 * semantics await DD-1 resolution (see docs/design/schema-freeze-review.md).
 */
export function checkReferentialIntegrity(doc: CampaignDoc): readonly IntegrityIssue[] {
  const issues: IntegrityIssue[] = [];

  /** Collected identifiers used as cross-references below. */
  const mapIds = new Set<string>();
  const panelIds = new Set<string>();
  /** All authored entity IDs (maps + panels + pins + links + routes). */
  const entityIds = new Set<string>();

  // Step 1 — claim every top-level ID (S2: duplicate detection).
  const seen = new Map<string, string>();
  const claimId = (id: string, path: string): void => {
    const firstPath = seen.get(id);
    if (firstPath !== undefined) {
      issues.push(integrityIssue(path, 'duplicate-id', `duplicate id "${id}" (already at ${firstPath})`, 'hard'));
      return;
    }
    seen.set(id, path);
  };

  registerMaps(doc.maps, mapIds, entityIds, issues, claimId);
  registerPanels(doc.panels, panelIds, entityIds, issues, claimId);
  registerMarkers(doc.markers, mapIds, panelIds, issues, entityIds, claimId);
  registerJournalLinks(doc.journalLinks, entityIds, issues, claimId);
  registerRoutes(doc.routes, mapIds, issues, claimId);
  registerPartyPosition(doc.partyPosition, mapIds, issues);

  return issues;
}

/* ------------------------------------------------------------------ */
/* Referential scanners (each encapsulates one entity type's checks).  */
/* ------------------------------------------------------------------ */

/** Register maps, collecting IDs and checking uniqueness (S2). Map IDs are also entity IDs: an Event Link endpoint may name a Map (mirrors the core's `entity_ids`). */
function registerMaps(
  maps: CampaignDoc['maps'],
  mapIds: Set<string>,
  entityIds: Set<string>,
  issues: IntegrityIssue[],
  claimId: (id: string, path: string) => void,
): void {
  maps.forEach((map, i) => {
    const path = `/maps/${String(i)}`;
    mapIds.add(map.id);
    entityIds.add(map.id);
    claimId(map.id, path);
  });
}

/** Register panels, collecting IDs for panel and entity lookups. */
function registerPanels(
  panels: CampaignDoc['panels'],
  panelIds: Set<string>,
  entityIds: Set<string>,
  issues: IntegrityIssue[],
  claimId: (id: string, path: string) => void,
): void {
  panels.forEach((panel, i) => {
    const path = `/panels/${String(i)}`;
    panelIds.add(panel.id);
    entityIds.add(panel.id);
    claimId(panel.id, path);
  });
}

/** Register markers — claims IDs, checks map+panel references. */
function registerMarkers(
  markers: CampaignDoc['markers'],
  mapIds: Set<string>,
  panelIds: Set<string>,
  issues: IntegrityIssue[],
  entityIds: Set<string>,
  claimId: (id: string, path: string) => void,
): void {
  markers.forEach((marker, i) => {
    const path = `/markers/${String(i)}`;
    entityIds.add(marker.id);
    claimId(marker.id, path);
    if (!mapIds.has(marker.mapId)) {
      issues.push(
        integrityIssue(`${path}/mapId`, 'orphan-marker-map', `Pin "${marker.name}" references a missing Map`),
      );
    }
    marker.panelIds.forEach((panelId, j) => {
      if (!panelIds.has(panelId)) {
        issues.push(
          integrityIssue(
            `${path}/panelIds/${String(j)}`,
            'orphan-marker-panel',
            `Pin "${marker.name}" references a missing panel`,
          ),
        );
      }
    });
  });
}

/** Register journal links — claims IDs, checks source/target references. */
function registerJournalLinks(
  links: CampaignDoc['journalLinks'],
  entityIds: Set<string>,
  issues: IntegrityIssue[],
  claimId: (id: string, path: string) => void,
): void {
  links.forEach((link, i) => {
    const path = `/journalLinks/${String(i)}`;
    claimId(link.id, path);
    if (!entityIds.has(link.fromId)) {
      issues.push(integrityIssue(`${path}/fromId`, 'orphan-link-endpoint', `Event Link references a missing source`));
    }
    if (!entityIds.has(link.toId)) {
      issues.push(integrityIssue(`${path}/toId`, 'orphan-link-endpoint', `Event Link references a missing target`));
    }
  });
}

/** Register routes — claims IDs, checks map reference. */
function registerRoutes(
  routes: CampaignDoc['routes'],
  mapIds: Set<string>,
  issues: IntegrityIssue[],
  claimId: (id: string, path: string) => void,
): void {
  routes.forEach((route, i) => {
    const path = `/routes/${String(i)}`;
    claimId(route.id, path);
    if (!mapIds.has(route.mapId)) {
      issues.push(integrityIssue(`${path}/mapId`, 'orphan-route-map', `Route "${route.name}" references a missing Map`));
    }
  });
}

/** Register party position — checks map reference (current + history). */
function registerPartyPosition(
  partyPos: CampaignDoc['partyPosition'],
  mapIds: Set<string>,
  issues: IntegrityIssue[],
): void {
  const partyPath = '/partyPosition';
  if (!mapIds.has(partyPos.mapId)) {
    // Hard, mirroring the core: the current position has no coherent repair when
    // its Map is missing (repointing would invent a Map). History entries below
    // stay quarantine — removing a trail entry invents nothing.
    issues.push(integrityIssue(`${partyPath}/mapId`, 'orphan-party-map', 'party position references a missing Map', 'hard'));
  }
  partyPos.history.forEach((entry, i) => {
    if (!mapIds.has(entry.mapId)) {
      issues.push(
        integrityIssue(
          `${partyPath}/history/${String(i)}/mapId`,
          'orphan-party-map',
          'party position history references a missing Map',
        ),
      );
    }
  });
}

/**
 * Combined entry point for the load AND the write path (S6).
 *
 * Structural first (fail fast with readable messages), then referential.
 * On `valid`, `doc` is the same value narrowed to `CampaignDoc` — the frozen
 * schema and the domain types are kept in lockstep (see schema-freeze review).
 */
export function validateCampaignDoc(json: unknown): CampaignValidation {
  const schemaIssues = validateAgainstSchema(json);
  if (schemaIssues.length > 0) {
    return { kind: 'invalid', issues: schemaIssues };
  }
  const doc = json as CampaignDoc;
  const integrityIssues = checkReferentialIntegrity(doc);
  if (integrityIssues.length > 0) {
    return { kind: 'invalid', issues: integrityIssues };
  }
  return { kind: 'valid', doc };
}
