/**
 * Search by meaning's catch-up pass, over a store the control plane opened.
 *
 * The gateway's `meaningPass` (`apps/mcp/src/search/meaning/catchup.js`),
 * imported rather than copied. The tier a note is embedded at is this
 * runtime's `effectiveVisibility`, injected exactly as fast search injects it,
 * and proven identical to the gateway's by `privacyEngine.test.ts`.
 *
 * ## Its census is a listing, never the bucket's search index
 *
 * It used to take its list of notes from the R2 shard index's docmap, and ran
 * a pass of that index first to get it. On a large workspace that index is
 * the thing that falls behind: @seyi's (9,000 notes, 2026-10-08) never
 * converged, so every catch-up pass spent itself on the shard index and the
 * meaning index stopped at its first forty notes. Search by meaning is what
 * replaces the bucket index, so it must not need it. A listing of the bucket
 * (the same walk the shard index lists with, which steps over `.context/`) is
 * a few dozen requests for ten thousand notes, and its versions are the same
 * listing tokens the docmap held, so a map written from either census reads
 * the same. A listing cut short deletes nothing outside what it reached, and
 * the pass is not ready until one finishes. One listing serves every pass
 * that fits in `MEANING_CENSUS_MS`.
 *
 * Like every scheduled search pass it reads every note, private ones included,
 * and answers nothing about them: counts only.
 */

import { meaningCheckpoint, recoverMeaningConflicts } from "./meaningCheckpoint";
import { effectiveVisibility, isPlumbing } from "../privacy";
import { createSearchBudget } from "../../../../mcp/src/search/maintain.js";
import { meaningPass } from "../../../../mcp/src/search/meaning/catchup.js";
import { meaningKeyOf } from "../../../../mcp/src/search/meaning/project.js";
import { listNoteObjects } from "../../../../mcp/src/search/shards/listing.js";
import { loadPrivacyState, type PrivacyState } from "./privacyState";
import type { FileStore } from "./store";
import type { IndexingPriorities } from "../indexingPriorities";

/**
 * List pages one census may spend: a million objects at a thousand a page,
 * far past any bucket today. A walk that runs out is reported as unfinished,
 * never as complete.
 */
const MEANING_LISTING_BUDGET = 1_000;

/**
 * How long one census is worked through before the next is taken. Each pass is `MEANING_PASS_NOTE_CAP` notes, and each
 * used to list every file again: after a big move on 2026-12-26 a chain of passes listed one workspace hundreds of times
 * in half an hour. Short, because a note edited or moved meanwhile waits for the next census: until then its passages
 * can carry the path it left, and a search judges a hit by that path (`canSee`). Rules are read again for each pass.
 */
export const MEANING_CENSUS_MS = 60_000;

export interface MeaningPassClient {
  upsert(vectors: unknown[]): Promise<number>;
  deleteByIds(ids: string[]): Promise<number>;
  existingIds(ids: string[]): Promise<Set<string>>;
  getByIds(ids: string[]): Promise<{ id: string; values: number[]; metadata: Record<string, unknown> }[]>;
}

export interface MeaningPassResult {
  embedded: number;
  /** Notes moved or renamed, pointed at their new path with no model call. */
  repathed?: number;
  deleted: number;
  notesIndexed: number;
  notesPending: number;
  /** Per indexing priority; absent when the bucket could not be listed. */
  priorities?: IndexingPriorities;
  ready: boolean;
  moved: boolean;
  /** The last pass left as much as it found: listing again at once would find the same notes it could not finish. */
  stuck?: boolean;
  /** One of our closed codes, never a provider's words. */
  failure: string | null;
  /** Which call failed, from our closed set (`http_400`, `timeout`, `internal`…). */
  failureCause: string | null;
  /** Fixed Cloudflare operation name, never a URL or note path. */
  failureOperation?: string | null;
  /** Numeric Cloudflare error codes only, never provider messages. */
  providerCodes?: number[];
  /** Fixed synthetic probe result; no note or provider text. */
  probeStatus?: "accepted" | "refused" | "other_error" | null;
  /** Rejected passage length only. */
  inputChars?: number | null;
}

export async function projectMeaningIndex(
  store: FileStore,
  meaning: {
    client: MeaningPassClient;
    embed: (texts: string[]) => Promise<number[][]>;
    generation: string;
  },
  /** `budget` is list pages, for a test to cut a walk short. `rules` reads the access rules as they are now: a store
   *  opened by the barrier answers with the ones it was opened with (`privacyAuthority.js`). */
  options: { budget?: number; noteCap?: number; now?: () => number; rules?: () => Promise<PrivacyState> } = {},
): Promise<MeaningPassResult> {
  const now = options.now ?? Date.now;
  const budget = createSearchBudget(options.budget ?? MEANING_LISTING_BUDGET);
  let listing: {
    entries: Map<string, { version: string; size?: number | null; noteId?: string }>;
    regionComplete: (path: string) => boolean;
    truncated: boolean;
  };
  try {
    await recoverMeaningConflicts(store, meaning.generation);
    listing = await listNoteObjects(store, budget, 0, (key: string) => key.endsWith(".md") && !isPlumbing(key));
  } catch {
    // The bucket could not be listed: nothing is decided from a census nobody
    // has, and the pass says which call failed.
    return {
      embedded: 0,
      deleted: 0,
      notesIndexed: 0,
      notesPending: 0,
      ready: false,
      moved: false,
      failure: "STORE_FAILED",
      failureCause: "listing",
    };
  }
  // Keyed by note id where the row has one (`meaningKeyOf`), so a moved or
  // renamed note is the same entry at a new path and is re-pathed, not
  // embedded again. Two rows naming one id (which the shared-id repair
  // exists for) keep the first, in path order; the other is embedded under
  // its path until it has an id of its own.
  const census = new Map<string, string>();
  const pathOfKey = new Map<string, string>();
  const sizes = new Map<string, number | null>();
  for (const [path, entry] of [...listing.entries].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    let key = meaningKeyOf(path, entry.noteId);
    if (census.has(key)) key = path;
    census.set(key, entry.version);
    pathOfKey.set(key, path);
    sizes.set(key, entry.size ?? null);
  }
  const rules = options.rules ?? (async () => await loadPrivacyState(store));
  const checkpoint = meaningCheckpoint(store);
  const once = async (state: PrivacyState) => await meaningPass(checkpoint.view as unknown as Parameters<typeof meaningPass>[0], {
    client: meaning.client,
    embed: meaning.embed,
    census,
    pathOf: (key: string) => pathOfKey.get(key) ?? key,
    visibilityOf: (path: string) => effectiveVisibility(path, state.rules, state.overrides),
    generation: meaning.generation,
    indexPending: listing.truncated ? 1 : 0,
    regionComplete: listing.regionComplete,
    sizeOf: (key: string) => sizes.get(key) ?? null,
    ...(options.noteCap === undefined ? {} : { noteCap: options.noteCap }),
  } as unknown as Parameters<typeof meaningPass>[1]);
  const until = now() + MEANING_CENSUS_MS;
  let pass = await once(await rules());
  const done = { embedded: pass.embedded, repathed: pass.repathed, deleted: pass.deleted };
  let stuck = false;
  // Again from the same census while it gets somewhere: what is left is what the last one's cap held back.
  while (pass.failure === null && pass.moved && !pass.ready && now() < until) {
    const left = pass.notesPending;
    // Rules that cannot be read end the run with what it did; the next link of the chain reads them, or says so.
    const state = await rules().catch(() => null);
    if (state === null) break;
    pass = await once(state);
    done.embedded += pass.embedded;
    done.repathed += pass.repathed;
    done.deleted += pass.deleted;
    stuck = pass.notesPending >= left;
    if (stuck) break;
  }
  // Even a time limit, unavailable rules or a failed model can leave
  // completed batches. Do not acknowledge progress before the map lands.
  try {
    await checkpoint.flush();
  } catch {
    if (pass.failure === null) pass = { ...pass, ready: false, failure: "STORE_FAILED", failureCause: "store" };
  }
  return { ...pass, ...done, stuck, moved: done.embedded + done.repathed + done.deleted > 0 };
}
