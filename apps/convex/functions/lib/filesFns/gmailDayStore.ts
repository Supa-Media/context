/**
 * The store a Gmail pass writes its days through: an existing day note is
 * rewritten through its collaboration document, like a Calendar day
 * (`writeSharedCalendarDay`) and like any save (`fileOps/writing.ts`).
 *
 * A day note someone has opened has a collaboration document, and every read
 * is materialized from it: one whose Markdown changed outside collaboration is
 * repaired back to the document's text (`finalizePending` in
 * `@context/collaboration`). `writeDayPart` used to `put` the Markdown alone,
 * so each later pass's mail was written and then undone by the next read, and
 * the day stayed at whatever it held when it was first opened (production,
 * 2026-10-19: a mailbox's days kept only their first hours). Here `get`
 * answers with the document's text and etag, and a `put` over that etag goes
 * through `replaceText`, so the day as read is the day as synced.
 *
 * Only day notes are routed. The day cache, the manifest and Contact pages
 * keep the plain store, and so does a day not yet written: creating it is an
 * ordinary write.
 *
 * A DAY NOBODY HAS OPENED STAYS PLAIN MARKDOWN (2026-11-28).
 *
 * Only a day with a collaboration document is routed, and nothing here starts
 * one (`readDocumentIfStarted`). The read used to be `readDocument`, which
 * starts a document for any day it reads, so every day a pass rebuilt (today
 * and yesterday, every pass) became a document, and every later pass with new
 * mail wrote it through `replaceText`: the state twice, each with the whole
 * day and a snapshot of its Yjs history, the Markdown, and an idle revision,
 * each sent to the workspace's object and again to its bucket. That was about
 * sixteen times the day's text per pass where a plain write is two, and it was
 * the largest share of the control plane's data egress (Convex usage,
 * 2026-11-28). A day with no document has only its Markdown, which is then
 * the whole state there is, so a conditional put of it is the complete save.
 * The first person or editor to open the day starts its document over the
 * Markdown as it then is, and from then on every pass goes through it as
 * before. A document started between this pass's read and its write is seen
 * at the write, which then goes through it from the Markdown etag the pass
 * read (`replaceText` takes that etag as its base, or answers a conflict and
 * the pass reads again). One started in the instant between that check and
 * the put can miss this pass's mail; the next pass rebuilds today and
 * yesterday through the document and puts it back.
 */

import {
  eligible as collaborationEligible,
  readDocumentIfStarted as readStartedCollaborationDocument,
  replaceText as replaceCollaborationText,
  supported as collaborationSupported,
} from "@context/collaboration";
import type { FileStore } from "../fileOps";

/** `…/2026-10-19.md` and its overflow parts, `…/2026-10-19-part-2.md`. */
const DAY_NOTE = /\/\d{4}-\d{2}-\d{2}(?:-part-\d+)?\.md$/;

/** A conflict the caller's read-compare-write loop answers by reading again. */
const RETRYABLE = new Set(["CONCURRENT_WRITE", "BASE_MISSING", "GENERATION_MISMATCH"]);

function codeOf(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : undefined;
}

/**
 * The read as the caller sees it: `raw`'s metadata (its etag, size, upload time and
 * the like) with its body answered from `text`, which has already been read.
 *
 * Never a spread of `raw`. An R2-shaped object (`r2Shaped`, the Tex store wire
 * behind a workspace object's bucket) keeps its `body` and `bodyUsed` as
 * enumerable getters, and the body getter throws "body already read" once
 * `text()` has spent it. Spreading invokes those getters, so every day read in
 * an object-home workspace threw, and every Gmail pass with mail died on it
 * (production, 2026-11-29). Accessors and methods are dropped here; the text
 * and buffer readers are rebuilt over `text`.
 */
function withText(raw: object, text: string): NonNullable<Awaited<ReturnType<FileStore["get"]>>> {
  const plain: Record<string, unknown> = {};
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(raw))) {
    if ("value" in descriptor && typeof descriptor.value !== "function") plain[name] = descriptor.value;
  }
  return {
    ...plain,
    text: async () => text,
    arrayBuffer: async () => new TextEncoder().encode(text).buffer as ArrayBuffer,
  } as unknown as NonNullable<Awaited<ReturnType<FileStore["get"]>>>;
}

export function gmailDayStore(store: FileStore, folder: string | undefined): FileStore {
  if (!collaborationSupported(store)) return store;
  const isDay = (key: string) => DAY_NOTE.test(key) && (folder === undefined || key.startsWith(`${folder}/`));

  const get: FileStore["get"] = async (key) => {
    const raw = await store.get(key);
    if (raw === null || !isDay(key)) return raw;
    const text = await raw.text();
    if (!collaborationEligible(key, text)) {
      return withText(raw, text);
    }
    // Never started here: a day with no document is its Markdown (see the header).
    const document = await readStartedCollaborationDocument(store, key);
    if (document === null) {
      return withText(raw, text);
    }
    return {
      etag: document.etag,
      text: async () => document.text,
      arrayBuffer: async () => new TextEncoder().encode(document.text).buffer as ArrayBuffer,
    };
  };

  const put: FileStore["put"] = async (key, value, options) => {
    const expectedEtag = options?.onlyIf?.etagMatches;
    if (!isDay(key) || typeof value !== "string" || expectedEtag === undefined || !collaborationEligible(key, value)) {
      return await store.put(key, value, options);
    }
    try {
      const current = await readStartedCollaborationDocument(store, key);
      // No document: the Markdown is the whole state, and the put is conditional on the etag the pass read.
      if (current === null) return await store.put(key, value, options);
      const replaced = await replaceCollaborationText(store, key, {
        documentId: current.documentId,
        expectedEtag,
        text: value,
      });
      return { etag: replaced.etag };
    } catch (error) {
      // `null` is the store's own "someone wrote first": `writeDayPart` reads again and retries.
      if (RETRYABLE.has(codeOf(error) ?? "")) return null;
      throw error;
    }
  };

  // Inherits the rest, so the store's seams (attached tree reads) still answer.
  const days = Object.create(store) as FileStore;
  days.get = get;
  days.put = put;
  return days;
}

/**
 * The days every Gmail pass rebuilds whether or not history named them: today
 * and yesterday, UTC, as the day notes are. A day frozen by an older pass, or one
 * whose write a pass lost, catches up on the next pass instead of waiting for
 * mail to land on it; an unchanged day re-renders identical and is not written.
 */
export function reconcileDays(now: number): string[] {
  const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  return [day(now - 24 * 60 * 60 * 1000), day(now)];
}

/**
 * History pages one Gmail pass walks, at up to a hundred records a page. A
 * cursor weeks behind drains this many pages a pass, its row kept due by
 * `catchUp`, rather than fetching thousands of messages before saving any:
 * one rate limit late in such a pass threw all of it away, and the next pass
 * asked Gmail the same question again (2026-10-19).
 */
export const GMAIL_PASS_HISTORY_PAGES = 3;
