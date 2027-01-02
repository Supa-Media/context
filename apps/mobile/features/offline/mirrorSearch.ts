import { during } from "../observability/timing/stalls";
import { currentEpoch } from "./epoch";
import type { CacheScope } from "./keys";
import { isNotePath, mirroredBodyAt, parseIndex, readIndex, type MirrorEntry, type MirrorIndex } from "./mirror";
import type { MirrorStore } from "./mirrorStoreCore";
import { searchAsked } from "./mirrorSearchAsked";
import { docOf, queryTerms, rankDocs, type DeviceSearchHit, type Doc } from "./searchRank";

export { MAX_SEARCHED_CHARS, fold, queryTerms } from "./searchRank";
export type { DeviceSearchHit } from "./searchRank";

/**
 * Search the copy of every note that is on this device.
 *
 * The console's search asks the gateway's index (`useContextSearch`,
 * `useBlendedSearch`), which is the right answer whenever there is a
 * connection and no answer at all without one: ten seconds of "Searching the
 * rest of this context…" and then "that search could not be run", on a phone
 * that holds every note body in its mirror. Apple Notes and Obsidian both
 * search with no signal; the owner wants this app to replace them. So this
 * answers from the mirror, in the server's own result shape
 * (`SearchAnswer.hits` — path, title, snippet lines) so every surface draws it
 * unchanged.
 *
 * ## It is a derivative of a derivative, and holds nothing of its own
 *
 * Non-negotiable #3: search indexes are disposable, rebuildable, never the
 * only copy of anything. This is the most disposable thing in the folder — an
 * in-memory copy of the mirror's bodies, pre-folded for comparison, that lives
 * as long as the process and is never written anywhere. Deleting it costs one
 * slower search.
 *
 * It is **reconciled with the mirror's index on every search**, which is what
 * lets it be a cache without being a second truth. The index is the mirror's
 * commit point (`mirror.ts`), so each query reads it and keeps exactly the
 * notes it names, at the version it names: a note pruned by a sync (a grant
 * lost elsewhere, a deletion) is gone from the very next search, a changed
 * note is re-read at its new etag, and nothing the index stopped naming can be
 * found. When the index has not changed since the last search — byte for
 * byte, which is the common case while somebody types — the reconcile is
 * skipped.
 *
 * `palette.ts` argues that its ranking must never memoize, because a memo
 * would outlive the listings it came from and rank notes no longer there. The
 * argument holds here and is met differently: this memo cannot outlive its
 * source, because the source is re-read before every use. What `palette.ts`
 * ranks is a few thousand names, which costs microseconds; what this searches
 * is megabytes of bodies behind one file read each, and re-reading all of them
 * per keystroke is seconds on a phone.
 *
 * ## One clearance, one workspace, and never ciphertext
 *
 *  - **Exactly the clearance asked for.** The mirror files an index under the
 *    tier it was synced at (`keys.ts`). This reads the index at `scope` and
 *    bodies at `scope`, and nothing else — not `readableAt`'s widening, under
 *    which an owner's offline *open* may fall back to a `team` copy. A search
 *    at `team` therefore cannot see a body filed at `private`, and an owner
 *    searches the copy that was synced for them. The cost is a context whose
 *    owner was just promoted from member: offline, until the next sync, their
 *    search finds nothing while a note can still be opened from the old copy —
 *    and the status line already says nothing is on the device at `private`.
 *  - **Keyed by store, clearance and workspace, and by session.** The memo is
 *    per `(scope, workspace)` under each store instance, and it is dropped
 *    whole when `epoch.ts` says the session changed — so a sign-out empties it
 *    even before `forget.ts` gets to `forgetMirrorSearch`, and a search that
 *    was running across a sign-out answers nothing rather than the old
 *    session's notes.
 *  - **An encrypted note is skipped whole** — its body is an envelope, and a
 *    needle matched against base64 is a hit nobody can read — and counted, so
 *    the surface can say "2 encrypted notes were not searched" rather than
 *    implying it looked. Skipped by name too: "not searched" is only true if
 *    none of it was. The quick-open list still names it, because a listing
 *    already does.
 *
 * ## Matching, and ranking
 *
 * Case and accents are ignored (`fold`), every word of the query must appear
 * somewhere in the note — title, path, or body — and a word matches anywhere
 * inside a word, the way Apple Notes and Obsidian's own search do. The gateway
 * stems instead; a local search that agreed with it word for word would need
 * its tokenizer and index, and substring matching finds a superset of what a
 * stem would.
 *
 * Notes whose **title or path** carry every word come first, then notes that
 * need the body for at least one — "the note called Budget" above "a note that
 * mentions the budget", which is the order somebody typing a name expects.
 * Within each, a better name match or more occurrences wins, then the path.
 *
 * ## What it costs
 *
 * **On a phone** the database finds the notes that carry every word
 * (`mirrorSearchAsked.ts`), and only the best of those are read and ranked
 * here: nothing is held. What follows is a copy that cannot be asked.
 *
 * The first search after a launch reads every body once (the mirror is one
 * file per note on native, one IndexedDB record on the web); after that a
 * search is a scan over folded strings in memory. `offlineMirrorSearch.test.ts`
 * measures 3,000 synthetic notes of ~2.5KB and prints both numbers. Memory is
 * roughly twice the text of the notes searched — the original, for snippets,
 * and the folded copy — bounded per note by `MAX_SEARCHED_CHARS`, and let go
 * two minutes after the last search.
 */

/** How many hits an answer carries. The gateway's own ceiling is fifty. */
export const DEFAULT_LIMIT = 50;

export interface DeviceSearchAnswer {
  /** Ranked, at most `limit`. The same shape as `SearchAnswer.hits`. */
  hits: DeviceSearchHit[];
  /** Every note that matched, before the cap. */
  matchCount: number;
  /** Notes whose text was searched. */
  searched: number;
  /** Notes skipped because their body is ciphertext. */
  encryptedSkipped: number;
  /**
   * Whether an index exists for this clearance and workspace at all. `false`
   * is "nothing of this context is on this device", which a surface must say
   * rather than drawing "no matches".
   */
  mirrored: boolean;
}

/* ---------------------------------- corpus -------------------------------- */

interface Corpus {
  /** The store it was read from — a memo from one store never answers for another. */
  store: MirrorStore;
  epoch: number;
  /** The held index, or its text from a store that holds none, to skip a reconcile when nothing moved. */
  seen: MirrorIndex | string;
  docs: Map<string, Doc>;
  encrypted: number;
}

/** Keyed `scope␟workspace`. One process, one mirror store, so one map. */
const corpora = new Map<string, Corpus>();
/** One reconcile at a time per key, so two quick searches do not read every body twice. */
const loading = new Map<string, Promise<unknown>>();
/**
 * Bumped by every `forgetMirrorSearch`, so a reconcile that was reading while
 * a workspace was forgotten neither keeps nor answers what it read.
 */
let generation = 0;

function keyOf(scope: CacheScope, workspaceId: string): string {
  return `${scope}\u001f${workspaceId}`;
}

/**
 * Drop what is held in memory for one workspace, or for all of them.
 *
 * `forget.ts` calls it beside every clear of the mirror. The epoch check makes
 * it redundant for a sign-out and the reconcile makes it redundant for a
 * workspace whose index is gone, so this is the belt with the braces: plaintext
 * a person was just told had left the device should not sit in memory until
 * the next search happens to notice.
 */
export function forgetMirrorSearch(workspaceId?: string): void {
  generation += 1;
  for (const key of [...corpora.keys()]) {
    if (workspaceId === undefined || key.endsWith(`\u001f${workspaceId}`)) corpora.delete(key);
  }
}

/** How long after the last search the notes' text stays in memory. */
export const SEARCH_KEPT_MS = 2 * 60_000;
let lettingGo: ReturnType<typeof setTimeout> | undefined;

/** Twice the text of every note is a lot to hold for a search that is over. */
function letGoLater(): void {
  clearTimeout(lettingGo);
  lettingGo = setTimeout(() => corpora.clear(), SEARCH_KEPT_MS);
  // Under Node, in the tests, a waiting timer would keep the process alive.
  (lettingGo as { unref?: () => void }).unref?.();
}

/** Bodies read at once. The store's queue is serial; this just keeps it fed. */
const READ_BATCH = 64;

async function reconcile(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
): Promise<Corpus | null> {
  const epoch = currentEpoch();
  const startedAt = generation;
  const key = keyOf(scope, workspaceId);
  let previous = corpora.get(key);
  if (previous !== undefined && (previous.epoch !== epoch || previous.store !== store)) {
    corpora.delete(key);
    previous = undefined;
  }
  /** A sign-out or a forget since this began: nothing read is kept or answered. */
  const ended = () => currentEpoch() !== epoch || generation !== startedAt;

  const raw = store.revision === undefined ? await store.readIndex(scope, workspaceId) : null;
  const held = store.revision === undefined ? null : await readIndex(store, scope, workspaceId);
  const seen = raw ?? held;
  if (ended()) return null;
  if (previous !== undefined && previous.seen === seen) return previous;
  const index = held ?? parseIndex(raw);
  if (seen === null || index === null) {
    corpora.delete(key);
    return null;
  }

  const docs = new Map<string, Doc>();
  const wanted: MirrorEntry[] = [];
  let encrypted = 0;
  for (const entry of index.entries.values()) {
    if (!entry.body || !isNotePath(entry.path)) continue;
    if (entry.encrypted === true) {
      encrypted += 1;
      continue;
    }
    const known = previous?.docs.get(entry.path);
    if (known !== undefined && known.etag === entry.etag) docs.set(entry.path, known);
    else wanted.push(entry);
  }
  for (let at = 0; at < wanted.length; at += READ_BATCH) {
    const batch = wanted.slice(at, at + READ_BATCH);
    const bodies = await Promise.all(
      batch.map((entry) => mirroredBodyAt(store, scope, workspaceId, entry)),
    );
    if (ended()) return null;
    during("search", () => batch.forEach((entry, n) => {
      const body = bodies[n];
      // A body the index names but the store does not have (a crash between
      // the two writes) is not searched; the next sync re-fetches it.
      if (typeof body === "string") docs.set(entry.path, docOf(entry.path, entry.etag, body));
    }));
  }

  const corpus: Corpus = { store, epoch, seen, docs, encrypted };
  corpora.set(key, corpus);
  return corpus;
}

function corpusFor(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
): Promise<Corpus | null> {
  const key = keyOf(scope, workspaceId);
  const previous = loading.get(key) ?? Promise.resolve();
  const next = previous.then(
    () => reconcile(store, scope, workspaceId),
    () => reconcile(store, scope, workspaceId),
  );
  const settled = next.catch(() => null);
  loading.set(key, settled);
  void settled.then(() => {
    if (loading.get(key) === settled) loading.delete(key);
  });
  return next;
}

/* ---------------------------------- search -------------------------------- */

const NOTHING: DeviceSearchAnswer = { hits: [], matchCount: 0, searched: 0, encryptedSkipped: 0, mirrored: false };

/**
 * Search the mirror of one context, at one clearance.
 *
 * Never throws: a store that cannot be read is a context with nothing on the
 * device, which is what `mirrored: false` says.
 */
export async function searchMirror(
  store: MirrorStore,
  scope: CacheScope,
  workspaceId: string,
  query: string,
  options: { limit?: number; stale?: () => boolean } = {},
): Promise<DeviceSearchAnswer> {
  const limit = options.limit ?? DEFAULT_LIMIT;
  const terms = queryTerms(query);
  const epoch = currentEpoch();
  const startedAt = generation;
  // A sign-out or a forget while this was reading answers nothing. Nor does a question nobody is asking now.
  const over = () => epoch !== currentEpoch() || generation !== startedAt || options.stale?.() === true;
  const asked = await searchAsked(store, scope, workspaceId, terms, limit, over).catch(() => undefined);
  if (over()) return NOTHING;
  if (asked !== undefined) return asked;
  let corpus: Corpus | null;
  letGoLater();
  try {
    corpus = await corpusFor(store, scope, workspaceId);
  } catch {
    corpus = null;
  }
  if (corpus === null) {
    return NOTHING;
  }
  const { docs, encrypted } = corpus;
  const found = during("search", () => (terms.length === 0 ? { hits: [], matchCount: 0 } : rankDocs(docs.values(), terms, limit)));
  return { ...found, searched: docs.size, encryptedSkipped: encrypted, mirrored: true };
}
