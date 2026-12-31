/**
 * Write a form's whole response file, through the note's collaboration document when one has started
 * (`reading.ts` opens one for an eligible note on a store that supports it), else with a conditional put.
 * Returns `{ etag }`, or `null` when another write got there first and the caller should re-read and retry.
 */

import {
  eligible as collaborationEligible,
  readDocumentIfStarted as readStartedCollaborationDocument,
  replaceText as replaceCollaborationText,
  supported as collaborationSupported,
} from "@context/collaboration";
import type { FileStore } from "./fileOps";

const RETRYABLE = new Set(["CONFLICT", "CONCURRENT_WRITE", "BASE_MISSING", "GENERATION_MISMATCH", "DOCUMENT_MISSING", "DELETED"]);

export async function writeResponsesFile(
  store: FileStore,
  responsesPath: string,
  stored: string,
  objectEtag: string,
  rendered: string,
): Promise<{ etag: string } | null> {
  if (collaborationSupported(store) && collaborationEligible(responsesPath, stored)) {
    try {
      const current = await readStartedCollaborationDocument(store, responsesPath);
      if (current !== null) {
        // `rendered` was built from `stored`, not from `current.text`. Passing
        // `current.etag` as the base would make `replaceText` treat the live
        // text as the base and rebase `rendered` over it, silently dropping a
        // response another submission committed since our read. Refuse and let
        // the caller re-read and re-apply, as the conditional put below does.
        if (current.text !== stored) return null;
        const replaced = await replaceCollaborationText(store, responsesPath, {
          documentId: current.documentId,
          expectedEtag: current.etag,
          text: rendered,
        });
        return { etag: replaced.etag };
      }
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
      if (RETRYABLE.has(code)) return null;
      throw error;
    }
  }
  return await store.put(responsesPath, rendered, { onlyIf: { etagMatches: objectEtag } });
}
