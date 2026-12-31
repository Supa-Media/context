/**
 * Rewriting the links that point at a path that moved.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import type { SaveNames } from "../nodes/movedNames";
import { isEncryptedNote } from "../noteEncryption";
import { canSee, effectiveVisibility, isPlumbing, narrowerVisibility } from "../privacy";
import { type Clearance } from "../clearance";
import { rewriteLinks } from "@context/shared/src/linkRewrite";
import { indexByName } from "@context/shared/src/links";
import {
  eligible as collaborationEligible,
  readDocument as readCollaborationDocument,
  replaceText as replaceCollaborationText,
  supported as collaborationSupported,
} from "@context/collaboration";
import { LIST_PAGE_CAP, type FileStore } from "./store";
import type { PrivacyState } from "./privacyState";
import type { TreeNames } from "./treeChecks";
import { attachedTree, namesListing } from "./walk";
import { bareNameOf } from "../../../../mcp/src/tree/links.js";
import { readForwarding } from "../../../../mcp/src/forwarding.js";
import { areaLineCandidates, movedAreaFolders, withAreaLine } from "../../../../mcp/src/moves/areaLines.js";
import { archiveRoots } from "../archiveRoots";

/**
 * How many notes a move will read looking for references to what moved.
 *
 * The gateway's `LINK_SCAN_CAP` and the same argument: a move is rare and
 * deliberate, so a full walk is the right trade, and "full" needs a number
 * because the bucket is a customer's. Past this the move still happens and the
 * rewrite is reported as **not done**, which is the honest failure — a partial
 * rewrite announcing success would leave somebody believing their links were
 * fixed.
 *
 * Where the tree's link facts are whole the count is of the notes that can
 * hold a link to what moved (`linkCandidates`), not of the workspace, so a
 * workspace of any size is rewritten; only where the facts cannot answer is
 * every visible note read, and counted, as before.
 */
const LINK_SCAN_CAP = 4000;

export interface ReferenceRewrite {
  /** Notes whose bodies were changed. */
  notes: number;
  /** Link targets moved across those notes. */
  links: number;
  /** The context was too large to walk, so nothing was rewritten. */
  capped: boolean;
  /** Notes that could not be read or saved, whose links still name the old place: a later pass takes these alone (`only`). */
  failed: string[];
}

/**
 * Point every link at where its note went.
 *
 * The control plane's half of the rule the gateway states in full at
 * `apps/mcp/src/links.js`: a reference follows what it points at, by default,
 * because a workspace whose links rot the first time somebody tidies a folder is a
 * workspace people stop tidying. A rename made in the console and the same rename
 * made through an MCP client have to do the same thing, and
 * `linkParity.test.ts` is what keeps the two engines honest about that.
 *
 * Three things here are decisions rather than mechanics, and each is the
 * gateway's:
 *
 *   - **Only what this caller can see.** The folder walk already withholds what
 *     `canSee` refuses and the manifest bookkeeping is built on that; a rewrite
 *     that reached further would be the one operation in this file that acts
 *     outside the caller's surface, and its *count* would be an inference
 *     channel about notes they cannot list.
 *   - **The moved notes are rewritten too.** A note carried by a folder move
 *     keeps every relative link it had, and each one now needs a different
 *     number of `../`.
 *   - **Names resolve as they were before the move**, because a bare
 *     `[[overview]]` was written against the bucket as it was.
 *
 * It runs after the move, so the visibility of every destination is
 * already settled and `canSee` below is asking about the bucket as it now is.
 * A failure to walk is reported, never thrown: the move has landed and must not
 * be undone because its bookkeeping could not finish.
 */
export async function rewriteReferences(
  store: FileStore,
  options: {
    clearance: Clearance;
    state: PrivacyState;
    renames: ReadonlyMap<string, string>;
    /** Told the new etag of every note this rewrites. See `movePath`'s `etag`. */
    onRewritten?: (key: string, etag: string) => void;
    /**
     * Rewrite these notes alone: the ones an earlier run for the same renames answered as `failed`. A note that run
     * did rewrite must not be taken again, because a moved note's relative links are read as written from its old
     * place, and after a rewrite they no longer are.
     */
    only?: readonly string[];
    /**
     * Rewrite the links to what moved and nothing else: a moved note's own relative links are left as written
     * (`movedNotes`). `queued` is both ends of the moves still waiting; `null` for too many to say. `names`: only
     * bare names and `area:` lines, saved its way, where the object's log follows the paths (`lib/nodes/movedNames.ts`); with `paths`, those too, for a move from before the log.
     */
    inbound?: { queued: readonly string[] | null; names?: { save: SaveNames; paths?: boolean } };
  },
): Promise<ReferenceRewrite> {
  if (options.renames.size === 0) return { notes: 0, links: 0, capped: false, failed: [] };

  const isInbound = options.inbound !== undefined;
  // Where the object's log follows the paths, only bare names (and `area:` lines) are this rewrite's to write.
  const namesOnly = options.inbound?.names !== undefined && options.inbound.names.paths !== true;
  const known = await lookedUp(store, options.renames, isInbound, namesOnly);
  let keys: string[] | null;
  try {
    keys = known === null
      ? await visibleNoteKeys(store, options.clearance, options.state, options.renames, isInbound)
      : visibleKeys(new Set(known.shared), options.clearance, options.state, options.renames, isInbound);
  } catch {
    return { notes: 0, links: 0, capped: true, failed: [] };
  }
  if (keys === null) return { notes: 0, links: 0, capped: true, failed: [] };
  const wasAt = new Map<string, string>();
  for (const [source, destination] of options.renames) wasAt.set(destination, source);
  // A bare link is followed only where it can mean one note, so these are every visible note, or every one whose name
  // loosely matches a name that moved, old or new (`lookedUp`): no other name can change what this rewrites. Only the
  // notes that can hold a link to what moved are read, so the cap is on those, not on the workspace.
  const archives = archiveRoots(options.state.rules);
  const byName = indexByName([...new Set(keys.map((key) => wasAt.get(key) ?? key))], archives);
  const names = indexByName(keys, archives); // as they are after the move
  const only = options.only === undefined ? null : new Set(options.only);
  const candidates = known === null && only === null ? await linkCandidates(store, options.renames, isInbound, namesOnly) : null;
  if (known !== null) {
    // Already at their names after the move, so no rename is applied to them again.
    keys = visibleKeys(new Set(only ?? known.reads), options.clearance, options.state, new Map(), isInbound).sort();
  }
  if (known === null && only !== null) {
    keys = keys.filter((key) => only.has(key));
  } else if (candidates !== null) {
    // A project's `area:` line names its area's folder, not a note, so no link fact points at it: when a front
    // note moved, every visible front note is read too (`apps/mcp/src/moves/areaLines.js`).
    const fronts = new Set(areaLineCandidates(keys, options.renames));
    keys = keys.filter((key) => candidates.has(key) || fronts.has(key));
  }
  if (keys.length > LINK_SCAN_CAP) return { notes: 0, links: 0, capped: true, failed: [] };

  const failed: string[] = [];
  let notes = 0;
  let links = 0;
  // Read a few notes ahead while the one before is judged and written: the
  // reads were one round trip each, in a row, and on a few hundred notes that
  // was most of a rename's time. Writes stay one at a time, in order.
  const texts = readAhead(store, keys, REFERENCE_READ_AHEAD);
  const reachable = reachableRenames(options.renames, options.state);
  const hasMoved = options.inbound === undefined ? null : await movedNotes(store, options.renames, options.inbound.queued);
  for (const key of keys) {
    // One note that cannot be read is that note's failure: thrown, it would send the whole move through again,
    // over notes already rewritten.
    let ahead: string | null;
    try {
      ahead = await texts.next(key);
    } catch {
      failed.push(key);
      continue;
    }
    if (ahead === null) continue;
    const renames = reachable(key);
    const fromPath = hasMoved === null ? (wasAt.get(key) ?? key) : key;
    const inbound = hasMoved === null ? undefined : { relative: hasMoved(key) ? ("keep" as const) : ("rooted" as const), names, ...(namesOnly ? { namesOnly: true as const } : {}) };
    const linksOf = (text: string) =>
      withAreaLine(rewriteLinks(text, { fromPath, toPath: key, renames, byName, names, inbound }), text, renames);
    if (linksOf(ahead) === null) continue;
    if (options.inbound?.names !== undefined) {
      const changed = await options.inbound.names.save(key, linksOf, { names, renames }).catch(() => null);
      if (changed === null) failed.push(key);
      else if (changed > 0) {
        notes += 1;
        links += changed;
      }
      continue;
    }
    // A note read ahead may have been edited since. Read it again before
    // writing, so a repair is never built on a version older than it was.
    let object: Awaited<ReturnType<FileStore["get"]>>;
    let text: string;
    try {
      object = await store.get(key);
      if (object === null) continue;
      text = await object.text();
    } catch {
      failed.push(key);
      continue;
    }
    // The links of an encrypted note are inside its ciphertext: never run the rewrite over it (the gateway's rule).
    if (isEncryptedNote(text)) continue;
    let rewritten = linksOf(text);
    if (rewritten === null) continue;
    /*
      A migrated note's Markdown is a materialization of its collaboration
      head. Route that rewrite through the same retained-base operation so a
      backlink repair cannot be discarded by the next collaborative read.
      Unmigrated or ineligible objects retain the ordinary raw write path.
    */
    let etag: string | undefined;
    if (collaborationSupported(store) && collaborationEligible(key, text) && !isEncryptedNote(text)) {
      let current: Awaited<ReturnType<typeof readCollaborationDocument>>;
      try {
        current = await readCollaborationDocument(store, key);
      } catch {
        failed.push(key);
        continue;
      }
      // Built on the document's own text: an edit it accepted may not have reached the Markdown yet, and a
      // rewrite of the Markdown would put the older text back over it.
      rewritten = linksOf(current.text);
      if (rewritten === null) continue;
      try {
        const replaced = await replaceCollaborationText(store, key, {
          documentId: current.documentId,
          expectedEtag: current.etag,
          text: rewritten.text,
        });
        etag = replaced.etag;
      } catch {
        // A migrated note must never fall back to a raw PUT. A move may have
        // changed its path between the listing and this repair; leaving the
        // repair pending is safer than overwriting a head at an old revision.
        const now = await textNow(async () => (await readCollaborationDocument(store, key)).text);
        if (now !== rewritten.text) {
          if (now !== null || !wasAt.has(key)) failed.push(key);
          continue;
        }
      }
    } else {
      // Against the version just read where the bucket can check it: an edit landing in between is kept, and
      // this note is left for the next pass rather than written over.
      const conditional = store.capabilities?.conditionalWrite === true && typeof object.etag === "string" && object.etag !== "";
      try {
        const put = conditional ? await store.put(key, rewritten.text, { onlyIf: { etagMatches: object.etag } }) : await store.put(key, rewritten.text);
        etag = put?.etag;
      } catch {
        const now = await textNow(async () => (await (await store.get(key))?.text()) ?? null);
        if (now !== rewritten.text) {
          if (now !== null || !wasAt.has(key)) failed.push(key);
          continue;
        }
      }
    }
    notes += 1;
    links += rewritten.changed;
    if (etag) options.onRewritten?.(key, etag);
  }
  return { notes, links, capped: false, failed };
}

/**
 * A note's text after a save that answered an error, or `null` when that cannot be read either. A save can land and
 * still fail (the edit kept, its Markdown not yet written): then the note is done. Where it cannot be told, a note that
 * itself moved is left to forwarding and never retried, since a second rewrite would point its relative links
 * somewhere else; any other note is safe to take again.
 */
async function textNow(read: () => Promise<string | null>): Promise<string | null> {
  try {
    return await read();
  } catch {
    return null;
  }
}

/**
 * The renames one referrer's links may follow: never to a name its own readers could not open. The gateway's
 * rule (`apps/mcp/src/tools/moves/references.js`, "A link may not be pointed somewhere its own note's readers
 * cannot go"): a link in a `team` note to a note moved into a private folder keeps its old name, which forwarding
 * still sends on for whoever may follow it, rather than spelling out where the private note went. A destination
 * as wide as the referrer, or wider, is followed.
 */
function reachableRenames(renames: ReadonlyMap<string, string>, state: PrivacyState): (key: string) => ReadonlyMap<string, string> {
  const destinations = [...renames].map(([from, to]) => ({ from, to, reach: effectiveVisibility(to, state.rules, state.overrides) }));
  return (key) => {
    const referrer = effectiveVisibility(key, state.rules, state.overrides);
    const followed = new Map<string, string>();
    for (const { from, to, reach } of destinations) if (narrowerVisibility(referrer, reach) === referrer) followed.set(from, to);
    return followed;
  };
}

/**
 * Whether the note at a path has moved, for an `inbound` pass: in this entry, before it (the forwarding ledger) or
 * since (the queue).
 *
 * A relative link means whatever its note's folder makes it mean, and nothing records which folder it was written in or
 * where its note stood when a queued move was made. So in a note that has moved, at all, it is left as written: every
 * rule that tried to tell the safe ones apart named the wrong note once another move landed. In a note that never moved
 * there is one folder it can mean. There it follows, written as a path from the root, so it still opens its note
 * if the note holding it moves next. A rooted link and a bare name say the same from anywhere, so they always follow.
 *
 * Both ends of a move count: a note back at its old name is at the `from` of the move out.
 */
async function movedNotes(
  store: FileStore,
  renames: ReadonlyMap<string, string>,
  queued: readonly string[] | null,
): Promise<(key: string) => boolean> {
  if (queued === null) return () => true;
  const places = new Set([...renames.keys(), ...renames.values(), ...queued]);
  for (const { from, to } of (await readForwarding(store)).entries as { from: string; to: string | null }[]) {
    places.add(from);
    if (to !== null) places.add(to);
  }
  return (key) => {
    // The note itself, or any folder it is in.
    for (let path = key; path !== ""; path = path.slice(0, Math.max(0, path.lastIndexOf("/")))) if (places.has(path)) return true;
    return false;
  };
}

/** Notes read ahead of the one being rewritten. */
const REFERENCE_READ_AHEAD = 8;

/** Renamed paths, or bare names, one facts read asks about: well inside the control plane's `MOVE_RENAMES_CAP`. */
const CANDIDATE_BATCH = 1_000;

/**
 * The notes a rewrite for `renames` must read, at their names after the move, from the tree's link facts
 * (`nodeLinks`), as the gateway narrows its own (`apps/mcp/src/tree/facts.js`): every note pointing at a
 * renamed path by path or at its bare name, every note changed since its links were read, and every renamed
 * note that holds links of its own (its relative links move with it). `null` where the facts cannot answer
 * (not whole yet), and every visible note is read as before.
 */
async function linkCandidates(store: FileStore, renames: ReadonlyMap<string, string>, inbound = false, namesOnly = false): Promise<Set<string> | null> {
  const tree = attachedTree<TreeNames>(store);
  if (typeof tree.links !== "function" || typeof tree.linking !== "function") return null;
  const sources = [...renames.keys()];
  const names = [...new Set(sources.map((path) => bareNameOf(path) as string))];
  const found = new Set<string>();
  const add = (path: string) => {
    found.add(renames.get(path) ?? path);
    // The note may have moved back since, as `visibleNoteKeys` says.
    if (inbound) found.add(path);
  };
  try {
    for (const [list, kind] of [[namesOnly ? [] : sources, "sources"], [names, "names"]] as const) {
      for (let at = 0; at < list.length; at += CANDIDATE_BATCH) {
        const batch = list.slice(at, at + CANDIDATE_BATCH);
        const answer = await tree.links(kind === "sources" ? { sources: batch, names: [] } : { sources: [], names: batch });
        if (answer === null) return null;
        for (const path of [...answer.pointing, ...answer.unparsed]) add(path);
      }
    }
    if (namesOnly) return found;
    // A moved note's own links are kept under either name, as far as the facts have followed the move.
    const ends = [...new Set([...renames.keys(), ...renames.values()])];
    for (let at = 0; at < ends.length; at += CANDIDATE_BATCH) {
      for (const path of await tree.linking(ends.slice(at, at + CANDIDATE_BATCH))) add(path);
    }
  } catch {
    return null;
  }
  return found;
}

/**
 * The same answer as the list of every note with `linkCandidates`, looked up: `reads`, the notes to read at their names
 * after the move, and `shared`, every note whose name loosely matches one that moved, before it or after. `null` where
 * the tree cannot look them up (`TreeNames.moveLinks`), and the rewrite lists.
 */
async function lookedUp(store: FileStore, renames: ReadonlyMap<string, string>, inbound: boolean, namesOnly: boolean): Promise<{ reads: string[]; shared: string[] } | null> {
  const tree = attachedTree<TreeNames>(store);
  if (typeof tree.moveLinks !== "function" || typeof tree.linking !== "function") return null;
  const sources = [...renames.keys()];
  const ends = [...new Set([...sources, ...renames.values()])];
  const bare = (paths: readonly string[]) => [...new Set(paths.map((path) => bareNameOf(path) as string))];
  try {
    const found = await tree.moveLinks({ sources: namesOnly ? [] : sources, names: bare(sources), shared: bare(ends), folders: movedAreaFolders(renames) });
    if (found === null) return null;
    const reads = new Set<string>();
    const linking: string[] = [];
    for (let at = 0; !namesOnly && at < ends.length; at += CANDIDATE_BATCH) linking.push(...(await tree.linking(ends.slice(at, at + CANDIDATE_BATCH))));
    for (const path of [...found.pointing, ...found.unparsed, ...linking, ...areaLineCandidates(found.areas, renames)]) {
      reads.add(renames.get(path) ?? path);
      // The note may have moved back since, as `visibleNoteKeys` says.
      if (inbound) reads.add(path);
    }
    return { reads: [...reads], shared: found.shared };
  } catch {
    return null;
  }
}

/**
 * Hands back each key's text in the order asked, keeping up to `depth` reads
 * in flight ahead of the caller. A key that is gone reads as `null`; a read
 * that fails throws when its key is asked for, as the plain read did.
 */
function readAhead(store: FileStore, keys: readonly string[], depth: number) {
  const pending = new Map<string, Promise<string | null>>();
  let started = 0;
  const read = async (key: string) => {
    const object = await store.get(key);
    return object === null ? null : await object.text();
  };
  const fill = () => {
    while (started < keys.length && pending.size < depth) {
      const key = keys[started];
      started += 1;
      const promise = read(key);
      // Asked for later; a failure is surfaced then, not as an unhandled rejection now.
      promise.catch(() => {});
      pending.set(key, promise);
    }
  };
  return {
    async next(key: string): Promise<string | null> {
      fill();
      const promise = pending.get(key) ?? read(key);
      pending.delete(key);
      fill();
      return await promise;
    },
  };
}

/**
 * Every note this caller can see, or `null` if the walk ran out of pages
 * before reaching the end.
 *
 * `null` rather than a short list, for the reason the folder walk gives about its
 * own `complete` flag: a truncated walk reads exactly like a finished one, and
 * the caller here would then rewrite part of a bucket and report a total.
 *
 * Listed from the Convex tree where it serves (`namesListing`), which may not
 * have heard of this move yet, so the renames are applied to what it lists:
 * an old name is dropped and its new one counted. Against a bucket that has
 * already moved, that changes nothing. An `inbound` pass runs behind the tree,
 * where a file at an old name is one that came back or took the name since, so
 * it keeps both.
 */
async function visibleNoteKeys(
  store: FileStore,
  clearance: Clearance,
  state: PrivacyState,
  renames: ReadonlyMap<string, string>,
  inbound = false,
): Promise<string[] | null> {
  const found = new Set<string>();
  const names = namesListing(store);
  let cursor: string | undefined;
  let complete = false;
  for (let page = 0; page < LIST_PAGE_CAP; page += 1) {
    const listing = await names.list({ prefix: "", cursor, limit: 1000 });
    for (const object of listing.objects ?? []) found.add(object.key);
    if (!listing.truncated) {
      complete = true;
      break;
    }
    const next = listing.cursor;
    // A page that reports more and hands back no way to ask for it is the
    // shape the folder walk documents: ending the walk here would return a short
    // list that reads like a complete one.
    if (!next || next === cursor) return null;
    cursor = next;
  }
  if (!complete) return null;
  return visibleKeys(found, clearance, state, renames, inbound);
}

/** The notes among `found` this caller can see, with the renames applied as `visibleNoteKeys` says. */
function visibleKeys(
  found: Set<string>,
  clearance: Clearance,
  state: PrivacyState,
  renames: ReadonlyMap<string, string>,
  inbound: boolean,
): string[] {
  for (const [source, destination] of renames) {
    if (!inbound) found.delete(source);
    found.add(destination);
  }
  const keys: string[] = [];
  for (const key of found) {
    if (isPlumbing(key) || !key.endsWith(".md")) continue;
    if (!canSee(key, clearance.scope, state.rules, state.overrides, clearance.names)) continue;
    keys.push(key);
  }
  return keys;
}
