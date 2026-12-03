/**
 * Parse stage 1 of the campaign load pipeline (Tech Spec v1.1 §4.3).
 *
 * This module is pure and domain-only. It turns raw `campaign.json` text into
 * either a typed document or readable rejection issues; it never throws into
 * UI state.
 *
 * Structural failures (malformed JSON, wrong major version, missing required
 * fields, malformed geometry) reject the document. Referential defects (S3)
 * do not: they are returned alongside a parsed document so the recovery layer
 * (pp-00014) can quarantine and report them instead of dropping data silently.
 */
import type { CampaignDoc } from './campaign.js';
import {
  checkReferentialIntegrity,
  validateAgainstSchema,
  type IntegrityIssue,
  type ValidationIssue,
} from './schema.js';

export type CampaignParseResult =
  | {
      readonly kind: 'parsed';
      readonly doc: CampaignDoc;
      readonly integrityIssues: readonly IntegrityIssue[];
    }
  | {
      readonly kind: 'rejected';
      readonly issues: readonly ValidationIssue[];
    };

/** Rule id for JSON parse failures (not a JSON-Schema keyword). */
export const PARSE_JSON_RULE = 'parse:json' as const;

function parseFailure(error: unknown): ValidationIssue {
  const detail = error instanceof Error ? error.message : String(error);
  return {
    path: '',
    rule: PARSE_JSON_RULE,
    message: `campaign.json could not be parsed as JSON: ${detail}`,
  };
}

/**
 * Parse and validate campaign JSON text.
 *
 * The returned `doc` is the same runtime object as the parsed JSON, so unknown
 * fields survive untouched (S1). `playerVisible` is never materialized; absent
 * fields stay absent and read as false through `isPlayerVisible()` (S7).
 */
export function parseCampaignJson(text: string): CampaignParseResult {
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch (error) {
    return { kind: 'rejected', issues: [parseFailure(error)] };
  }

  const schemaIssues = validateAgainstSchema(json);
  if (schemaIssues.length > 0) {
    return { kind: 'rejected', issues: schemaIssues };
  }

  const doc = json as CampaignDoc;
  return {
    kind: 'parsed',
    doc,
    integrityIssues: checkReferentialIntegrity(doc),
  };
}
