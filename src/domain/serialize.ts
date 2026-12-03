/**
 * Writer-side serialization guard (Tech Spec v1.1 §5.1, INV-2).
 *
 * This is the domain half of "invalid state never reaches the writer": the
 * storage seam (pp-00012) must call this guard before handing JSON to Rust,
 * which re-validates as defense in depth.
 *
 * Unlike the loader (`load.ts`), the writer is strict: referential defects
 * block serialization because a document with unresolved orphans is not a
 * valid state to persist.
 */
import { validateCampaignDoc, type ValidationIssue } from './schema.js';

export type CampaignSerializeResult =
  | { readonly kind: 'serialized'; readonly json: string }
  | { readonly kind: 'invalid'; readonly issues: readonly ValidationIssue[] };

/**
 * Validate and serialize a campaign document.
 *
 * Unknown fields survive because the validated runtime object is serialized
 * as-is (S1). Absent `playerVisible` stays absent; no default is injected (S7).
 */
export function serializeCampaignDoc(doc: unknown): CampaignSerializeResult {
  const validation = validateCampaignDoc(doc);
  if (validation.kind === 'invalid') {
    return { kind: 'invalid', issues: validation.issues };
  }

  const json = JSON.stringify(validation.doc, null, 2);
  return { kind: 'serialized', json: `${json}\n` };
}
