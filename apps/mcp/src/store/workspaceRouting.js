/**
 * Note texts and shared-editing history, routed to the workspace's object by
 * its home (decided by the owner, 2026-11-01;
 * `docs/decisions/storage-and-credentials/workspace-objects.md`).
 *
 * Only keys `isWorkspaceObjectKey` names move (`notes/<noteId>.md`,
 * `.context/collaboration/…`); every other key is the bucket's as before.
 * The home rides on the binding the control plane serves (`notesHome`, set by
 * the same switch that calls the object's `setHome`); a binding naming none is
 * `bucket`, and the object is never called:
 *
 * - `bucket`: nothing changes; the object is never called again for a key.
 * - `dual`: reads and conditional writes go to the bucket, and every write and
 *   delete is mirrored to the object unconditionally, so the object fills
 *   while the bucket stays the truth.
 * - `object`: reads and conditional writes go to the object. Every write and
 *   delete is still made in the bucket, as the backup copy written behind,
 *   never read on a request once the workspace is backfilled. Before then a
 *   note missing from the object is read from the bucket and copied in.
 *
 * Saved versions (`.context/collaboration/v1/revisions/`) are the exception
 * in `object`: the object keeps each document's current and pending ones, and
 * one it lacks is read from the bucket and never copied in. Saving a
 * document's state drops the object's copies of the versions it no longer
 * names, and a listing that reaches them is the bucket's. One the bucket does
 * not hold is kept instead: the copy and compare check cannot repair a missing
 * older revision, because it skips them when it walks the bucket, so the
 * object's copy may be the only one.
 *
 * Because both sides are written in every home but `bucket`, a request built
 * from a binding a moment older than a switch reads a current copy either way. A mirror
 * write that fails is logged and never fails the caller's write; the copy
 * and compare check finds and repairs it.
 */

import { r2Shaped } from "../texStore/wire.js";
import { lastWriteEach } from "../workspaceStore/lastWrite.js";
import { MailReadOnly } from "../workspaceStore/memoCheck.js";
import { SeatReadOnly } from "../workspaceStore/seatCheck.js";
import { HOMES, REVISIONS, documentStateId, isHome, isRevisionKey, isWorkspaceObjectKey } from "../workspaceStore/api.js";
import { ownSave } from "./ownSave.js";
import { sweepOneDocument } from "./revisionSweep.js";
import { isNotePath } from "../../../../packages/shared/src/texShared/fileKinds.cjs";

/** A saved version larger than this is not copied back to the bucket inside a request (`remirror`). */
export const REMIRROR_MAX_BYTES = 2 * 1024 * 1024;
/** A handed-back write larger than this is logged by size (`copyHandedBack`). */
const LARGE_HANDED_BACK_BYTES = 1024 * 1024;
const sizeOfBody = (body) => (typeof body === "string" ? body.length : body?.byteLength ?? 0);

/**
 * Every revision a document state names, found without parsing it: a state can be 10 MB, and parsing it held several
 * times that in the gateway on every save (`projects/context-mcp-memory`, 2026-12-05). Any `"revision":"<id>"` in it
 * counts, which can only name more than its `revision` and `pending.revision`, so pruning keeps more, never less.
 */
export function namedRevisions(text) {
  const named = new Set();
  for (const match of text.matchAll(/"revision"\s*:\s*"([^"\\]{1,200})"/g)) named.add(match[1]);
  return named;
}

const routedPrefix = (prefix) => typeof prefix === "string" && (prefix.startsWith("notes/") || prefix.startsWith(".context/collaboration/"));

/** A workspace note's key in its object, the one form `ws.collab.read` serves (`workspaceStore/collabRead.js`). */
const OBJECT_NOTE_KEY = /^notes\/[A-Za-z0-9-]{1,128}\.md$/;

/** A listing that could name an older saved version, which only the bucket holds whole. */
const coversRevisions = (prefix) => typeof prefix === "string" && (REVISIONS.startsWith(prefix) || prefix.startsWith(REVISIONS));
/**
 * How long a saved version no document names yet is kept in the object: a version kept when its person went idle,
 * or one an older writer made before the document that names it (`commitSnapshot`), may still be in flight.
 */
export const REVISION_GRACE_MS = 10 * 60 * 1000;
/**
 * Older saved versions one save removes from the object at most, from one listing page. The prune runs behind every
 * save of a document; walking every version each time (up to 100 pages, a bucket check and a delete for each) kept a
 * busy note's write alive in its isolate long after the answer, holding all of it (gateway memory kills,
 * 2026-12-05). What is left is removed by the next saves, a few at a time; nothing is lost by waiting.
 */
export const PRUNE_PER_SAVE = 20;
/** Versions one save lists, and bucket checks it makes, at most: an unmirrored version is checked again by later saves. */
export const PRUNE_LISTED = 200;
const PRUNE_CHECKS = PRUNE_PER_SAVE * 2;
/**
 * Versions with no bucket copy one save copies there at most. Their copy behind the response died with its isolate
 * (no error is logged then), leaving the object the only holder: 347 such checks in @supa in an hour, 2026-12-05. The
 * save after the copy prunes them as usual.
 */
export const REMIRROR_PER_SAVE = 5;


/**
 * @param {object} store the bucket's store
 * @param {{workspaceId: string, client?: object|null, known?: {home?: string, backfilledAt?: number|null}|null, now?: () => number, defer?: ((promise: Promise<unknown>) => void)|null, log?: (event: string, fields: object) => void}} options
 *   `client` is `workspaceClient(env, workspaceId)`; absent, the store is returned as it is. `known` is the home the
 *   control plane carried on the binding (`notesHome`, `notesBackfilledAt`): when it names a home the object is not asked.
 *   `defer` lets the bucket's backup write finish after the response (`ctx.waitUntil`); without it the write is awaited.
 */
export function withWorkspaceRouting(store, { workspaceId, client = null, known = null, now = Date.now, defer = null, log = () => {}, readAhead = null } = {}) {
  if (!store || !client || typeof workspaceId !== "string" || workspaceId === "") return store;
  const object = client.bodies;

  // The binding's home, as the control plane carries it. None named is the bucket: the object is never asked.
  const held = { home: isHome(known?.home) ? known.home : HOMES.BUCKET, backfilledAt: typeof known?.backfilledAt === "number" ? known.backfilledAt : null };
  if (held.home === HOMES.BUCKET) return store;
  const state = async () => held;

  // One key's backup writes land in the order they were made: written behind the response, two saves of one note
  // in a request would otherwise race, and the older could land last.
  const queued = new Map();
  const mirror = (label, key, work) => {
    const before = queued.get(key) ?? Promise.resolve();
    const running = before.then(async () => {
      try {
        await work();
      } catch (error) {
        log("workspace_mirror_failed", { workspaceId, op: label, key, error: String(error?.message ?? error) });
      }
    });
    queued.set(key, running);
    running.then(() => {
      if (queued.get(key) === running) queued.delete(key);
    });
    // `defer` answers `false` when it has nothing to hand the work to yet (a session store opened before its
    // request's `ctx` was laid on it, `sessionStore.js`): the write is then awaited, never dropped.
    if (typeof defer === "function" && defer(running) !== false) return Promise.resolve();
    return running;
  };

  /** Which side is read, and which side is mirrored, for one key. */
  const sides = async (key) => {
    if (!isWorkspaceObjectKey(key)) return null;
    const { home, backfilledAt } = await state();
    if (home === HOMES.OBJECT) return { primary: object, secondary: store, home, backfilled: typeof backfilledAt === "number" };
    if (home === HOMES.DUAL) return { primary: store, secondary: object, home, backfilled: false };
    return null;
  };

  /** A saved version the bucket lacks, copied there from the object as it is. Never deletes; never fails the save. */
  const remirror = async (key) => {
    try {
      const found = await object.get(key);
      if (found === null || found === undefined) return;
      // A saved version can be tens of MB, and the gateway isolate has 128 for every request in it: a large one is left
      // for a sweep that does not run in a request (`projects/context-mcp-memory`, 2026-12-05).
      if (Number.isFinite(found.size) && found.size > REMIRROR_MAX_BYTES) {
        log("workspace_revision_remirror_skipped", { workspaceId, key, bytes: found.size });
        return;
      }
      await store.put(key, new Uint8Array(await found.arrayBuffer()), { onlyIf: { absent: true } });
      log("workspace_revision_remirrored", { workspaceId, key });
    } catch (error) {
      log("workspace_mirror_failed", { workspaceId, op: "remirror", key, error: String(error?.message ?? error) });
    }
  };

  /**
   * After a document's state is saved in the object, drop the object's copies of that document's saved versions it
   * no longer names (its `revision` and `pending.revision` stay), once older than the grace. The bucket keeps them all.
   */
  const pruneRevisions = async (documentId, bytes) => {
    let named;
    try {
      named = namedRevisions(typeof bytes === "string" ? bytes : new TextDecoder().decode(bytes));
    } catch {
      return;
    }
    if (named.size === 0) return;
    const prefix = `${REVISIONS}${documentId}/`;
    const before = now() - REVISION_GRACE_MS;
    let removed = 0;
    let checked = 0;
    let remirrored = 0;
    {
      const page = await object.list({ prefix, limit: PRUNE_LISTED });
      for (const entry of page?.objects ?? []) {
        if (removed >= PRUNE_PER_SAVE || checked >= PRUNE_CHECKS) break;
        const revision = entry.key.slice(prefix.length).replace(/\.json$/, "");
        const uploaded = new Date(entry.uploaded ?? 0).getTime();
        if (named.has(revision) || !Number.isFinite(uploaded) || uploaded >= before) continue;
        // Only ever a second copy comes out. A mirror write that failed is logged and never fails the caller's
        // write, so the object can hold the only copy of a version; deleting that one would lose customer-owned
        // editing history, and no parity side could see the gap afterwards (walking the bucket skips older
        // revisions, and walking the object no longer finds the key).
        checked += 1;
        if ((await store.head(entry.key)) === null) {
          log("workspace_revision_unmirrored", { workspaceId, key: entry.key });
          if (remirrored < REMIRROR_PER_SAVE) {
            remirrored += 1;
            await remirror(entry.key);
          }
          continue;
        }
        await object.delete(entry.key);
        removed += 1;
      }
    }
  };

  /**
   * A document's own save prunes it, then sweeps one other document (`revisionSweep.js`), in that key's queue: after
   * the save's backup copy and its own prune, never beside them.
   */
  const pruneAndSweep = async (key, documentId, bytes) =>
    await mirror("prune", key, async () => {
      await pruneRevisions(documentId, bytes);
      await sweepOneDocument({ workspaceId, object, savedId: documentId, prune: pruneRevisions, log });
    });

  const wrapped = Object.create(Object.getPrototypeOf(store), Object.getOwnPropertyDescriptors(store));
  /*
   * Who the request is (`store.actor = actorFor(session)`, set by the route on the outermost store once the session is
   * authenticated), held here so a save this layer sends to the object can say who is writing, for a memo
   * (`workspaceStore/memoCheck.js`). An accessor, so the layers above, which copy this one's property descriptors
   * (`idLayout.js`, `noteCap.js`), set it here; and not enumerable, so a copy of the store by spread does not carry it.
   */
  let actor = store.actor ?? null;
  Object.defineProperty(wrapped, "actor", { get: () => actor, set: (value) => { actor = value ?? null; }, enumerable: false, configurable: true });
  /** `{userId, grantId, handle, helper?}` from the authenticated actor, never from the request body; null for none. */
  const writer = () => {
    if (actor === null || typeof actor !== "object") return null;
    const text = (value) => (typeof value === "string" && value !== "" ? value : null);
    return { userId: text(actor.userId), grantId: text(actor.grantId), handle: text(actor.name), ...(actor.helper ? { helper: true } : {}), ...(ownSave(actor) ? { own: true } : {}) };
  };
  const withWriter = () => {
    const who = writer();
    return who === null ? {} : { writer: who };
  };

  const plainOptions = (options) => {
    if (!options || typeof options !== "object") return options;
    const { onlyIf: _onlyIf, memberEdit: _memberEdit, ...rest } = options;
    return rest;
  };

  const memberEditOf = (options) => {
    const member = options?.memberEdit;
    if (!member || typeof member !== "object" || typeof member.userId !== "string" || member.userId === "") return null;
    return { userId: member.userId, ...(typeof member.path === "string" && member.path !== "" ? { path: member.path } : {}) };
  };
  const memberUnavailable = (message = "the workspace object could not judge this save yet") => Object.assign(new Error(message), { code: "MEMBER_EDIT_UNAVAILABLE" });
  const memberRefused = (message = 'This action requires the "editor" role or higher.') => Object.assign(new Error(message), { code: "INSUFFICIENT_ROLE" });
  const memberAnswerError = (answer) => {
    if (answer?.code === "INSUFFICIENT_ROLE") return memberRefused(typeof answer.message === "string" && answer.message !== "" ? answer.message : undefined);
    return memberUnavailable(typeof answer?.message === "string" && answer.message !== "" ? answer.message : undefined);
  };
  /**
   * One member save on a key the object cannot write (a bucket-held sheet, `files/<id>.csv` in production). The object
   * re-checks the grant and marks and opens a hold in the same call (`ws.file.memberHold`, `memberHold.js`); every
   * call that could narrow the grant waits while the hold is live, so the bucket put inside `write` cannot be
   * separated from its check by a revocation or narrowing mark. The hold is released in `finally`.
   */
  const withMemberHold = async (member, key, write) => {
    if (typeof member.path !== "string" || member.path === "") throw memberUnavailable();
    if (typeof client.memberFileHold !== "function" || typeof client.memberFileRelease !== "function") throw memberUnavailable();
    let answer;
    try {
      answer = await client.memberFileHold({ path: member.path, key, memberEdit: { userId: member.userId } });
    } catch (error) {
      if (error?.code === "MEMBER_EDIT_UNAVAILABLE" || error?.code === "INSUFFICIENT_ROLE") throw error;
      throw memberUnavailable();
    }
    if (answer?.served !== true) throw memberAnswerError(answer);
    if (typeof answer.token !== "string" || answer.token === "") throw memberUnavailable();
    try {
      return await write();
    } finally {
      try {
        await client.memberFileRelease({ token: answer.token });
      } catch {
        // The hold expires by itself at `MEMBER_HOLD_TTL_MS`.
      }
    }
  };

  for (const method of ["get", "head"]) {
    if (typeof store[method] !== "function") continue;
    wrapped[method] = async (key, ...rest) => {
      const routed = await sides(key);
      if (routed === null) return await store[method](key, ...rest);
      const found = await routed.primary[method](key, ...rest);
      if (found !== null || routed.home !== HOMES.OBJECT) return found;
      // An older saved version is never copied in: the bucket keeps those, and answers for them.
      if (isRevisionKey(key)) return await store[method](key, ...rest);
      if (routed.backfilled) return found;
      // Object home, not yet backfilled: the bucket still has it. Copy it in, then answer from the object.
      const fromBucket = await store.get(key);
      if (fromBucket === null) return null;
      const contentType = fromBucket.httpMetadata?.contentType ?? fromBucket.contentType;
      await object.put(key, await fromBucket.arrayBuffer(), {
        ...(contentType ? { contentType } : {}),
        ...(fromBucket.customMetadata ? { customMetadata: fromBucket.customMetadata } : {}),
        onlyIf: { absent: true },
      }).catch(() => null);
      log("workspace_note_copied_on_read", { workspaceId, key });
      return await object[method](key, ...rest);
    };
  }

  if (typeof store.put === "function") {
    wrapped.put = async (key, value, options = {}) => {
      const routed = await sides(key);
      const member = memberEditOf(options);
      // A malformed member save never falls back to an ordinary put: fail closed, retryable.
      if (options?.memberEdit !== undefined && options?.memberEdit !== null && member === null) throw memberUnavailable();
      if (routed === null) {
        // A key the bucket holds (a sheet's `files/<id>.csv` in production): the object cannot write it, so it
        // judges the grant and holds every narrowing change while this gateway writes the bucket.
        if (member === null) return await store.put(key, value, options);
        const { memberEdit: _memberEdit, ...clean } = options;
        return await withMemberHold(member, key, async () => await store.put(key, value, clean));
      }
      const bytes = value instanceof Uint8Array || typeof value === "string" ? value : new Uint8Array(await new Response(value).arrayBuffer());
      const who = writer();
      // The saver rides on note writes: an object key under `notes/`, or a key whose name ends in `.md` as written (a bare `.md`
      // name too). `isNotePath` also takes `.MD`, which the earlier `endsWith` check did not, so the written ending is kept.
      const putOptions = who?.userId && typeof key === "string" && (key.startsWith("notes/") || ((isNotePath(key) || key.slice(key.lastIndexOf("/") + 1) === ".md") && key.slice(-3) === ".md")) ? { ...options, saver: who.userId } : options;
      let written;
      if (member !== null && routed.primary === object) {
        // A member's sheet save: the object re-checks the edit grant and narrowing marks in the same call as its
        // conditional put (`ws.file.memberPut`, `memberFilePut.js`), so a grant changed after the door answered lands
        // nothing. A refused save never falls back to the gateway's engine or the bucket alone.
        if (typeof value !== "string" || typeof member.path !== "string" || member.path === "") throw memberUnavailable();
        if (typeof client.memberFilePut !== "function") throw memberUnavailable();
        let answer;
        try {
          answer = await client.memberFilePut({
            path: member.path,
            key,
            text: value,
            expectedEtag: options?.onlyIf?.etagMatches,
            memberEdit: { userId: member.userId },
            ...(typeof putOptions?.saver === "string" && putOptions.saver !== "" ? { saver: putOptions.saver } : {}),
            ...(putOptions?.own === true ? { own: true } : {}),
          });
        } catch (error) {
          if (error?.code === "MEMBER_EDIT_UNAVAILABLE" || error?.code === "INSUFFICIENT_ROLE") throw error;
          throw memberUnavailable();
        }
        if (answer?.served !== true) throw memberAnswerError(answer);
        written = answer.written ?? null;
      } else if (member !== null) {
        // Any other primary (dual home): the object holds the grant for the bucket put as it does for a bucket key.
        const { memberEdit: _memberEdit, ...clean } = putOptions;
        written = await withMemberHold(member, key, async () => await routed.primary.put(key, bytes, clean));
      } else {
        written = await routed.primary.put(key, bytes, putOptions);
      }
      if (written !== null) {
        // A save's `beforePut` may rewrite what is stored (a note's links as it is decrypted): mirror and prune the
        // bytes that actually landed, not the caller's original text. If those bytes cannot be read back, mirror
        // nothing rather than the stale submitted bytes (or resurrect a concurrent delete in the backup).
        let stored = bytes;
        let readable = true;
        if (written.replaced === true) {
          readable = false;
          try {
            const landed = await routed.primary.get(key);
            if (landed === null || landed === undefined) {
              log("workspace_replaced_readback_missing", { workspaceId, key });
            } else {
              stored = new Uint8Array(await landed.arrayBuffer());
              readable = true;
            }
          } catch (error) {
            log("workspace_replaced_readback_failed", { workspaceId, key, error: String(error?.message ?? error) });
          }
        }
        if (readable) {
          await mirror("put", key, () => routed.secondary.put(key, stored, plainOptions(options)));
          const documentId = routed.home === HOMES.OBJECT ? documentStateId(key) : null;
          if (documentId !== null) await pruneAndSweep(key, documentId, stored);
        }
      }
      return written;
    };
  }

  if (typeof store.delete === "function") {
    wrapped.delete = async (keys, ...rest) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const moving = [];
      for (const key of list) if ((await sides(key)) !== null) moving.push(key);
      if (moving.length === 0) return await store.delete(keys, ...rest);
      // A conditional delete (`onlyIf`, from collaboration's purge, erase and recoveries) names the version the
      // caller read, from the side reads come from. That side decides, and a refusal (`null`: a newer write won)
      // leaves BOTH copies; deleting the other copy anyway is how a key went missing from one side alone.
      const [options, ...more] = rest;
      const conditional = options?.onlyIf !== undefined && options?.onlyIf !== null;
      // The side reads come from is deleted first and its failure is the caller's; the other copy follows.
      if (held.home === HOMES.OBJECT) {
        for (const key of moving) {
          const removed = await object.delete(key, ...rest);
          if (conditional && removed === null) return null;
        }
        // The bucket's copy follows unconditionally: the condition named the object's version, not the bucket's.
        return await store.delete(keys, ...(conditional ? [plainOptions(options), ...more] : rest));
      }
      const answer = await store.delete(keys, ...rest);
      if (conditional && answer === null) return answer;
      for (const key of moving) await mirror("delete", key, () => object.delete(key));
      return answer;
    };
  }

  for (const method of ["exists", "existsMetadata"]) {
    if (typeof store[method] !== "function") continue;
    wrapped[method] = async (key, ...rest) => {
      const routed = await sides(key);
      if (routed === null || routed.primary === store) return await store[method](key, ...rest);
      return (await wrapped.head(key)) !== null;
    };
  }

  if (typeof store.copy === "function") {
    wrapped.copy = async (source, destination, options = {}) => {
      if ((await sides(source)) === null && (await sides(destination)) === null) return await store.copy(source, destination, options);
      if (options?.onlyIf?.absent === true && (await wrapped.head(destination)) !== null) return null;
      const found = await wrapped.get(source);
      if (found === null) return null;
      const contentType = found.httpMetadata?.contentType ?? found.contentType;
      return await wrapped.put(destination, new Uint8Array(await found.arrayBuffer()), {
        ...(contentType ? { contentType } : {}),
        ...(found.customMetadata ? { customMetadata: found.customMetadata } : {}),
      });
    };
  }

  if (typeof store.list === "function") {
    wrapped.list = async (options = {}) => {
      if (!routedPrefix(options?.prefix)) return await store.list(options);
      const { home, backfilledAt } = await state();
      // A listing is the object's only once it holds everything; until then the bucket's is the complete one.
      // Saved versions never are the object's whole (it keeps the current ones), so a listing that reaches them
      // (an export, a purge) is the bucket's, which every version is written to.
      if (home === HOMES.OBJECT && typeof backfilledAt === "number" && !coversRevisions(options?.prefix)) return await object.list(options);
      return await store.list(options);
    };
  }

  /**
   * A whole-note save's editing history, run in the object in one call (`workspaceStore/collabReplace.js`), for an
   * object-home workspace the object holds whole. Every write it made is copied to the bucket behind the response,
   * exactly as `put` copies one, and a document state it wrote prunes the object's older versions the same way.
   * `null` when the object did not serve it (not held there, the row moved, a version only the bucket keeps): the
   * caller then runs the engine through this store, as before.
   */
  /**
   * Every write the object's engine made (`collabReplace.js`, `collabRead.js`), copied to the bucket behind the
   * response exactly as `put` copies one, and a document state it wrote prunes the object's older versions the same way.
   */
  const copyHandedBack = async (answer) => {
    const handed = lastWriteEach(Array.isArray(answer?.writes) ? answer.writes : []);
    // Sizes of what the object handed this isolate to copy, when one is large: every byte of it is held here until the
    // bucket has it (`projects/context-mcp-memory`, 2026-12-05: a 10 MB document state rewritten on every save).
    const largest = handed.reduce((most, write) => (sizeOfBody(write.body) > sizeOfBody(most?.body) ? write : most), null);
    if (largest !== null && sizeOfBody(largest.body) > LARGE_HANDED_BACK_BYTES) {
      log("workspace_handed_back_large", {
        workspaceId,
        writes: handed.length,
        bytes: handed.reduce((sum, write) => sum + sizeOfBody(write.body), 0),
        largest: sizeOfBody(largest.body),
        kind: documentStateId(largest.key) !== null ? "state" : isRevisionKey(largest.key) ? "revision" : "other",
        document: documentStateId(largest.key),
      });
    }
    for (const write of handed) {
      await mirror("put", write.key, () => store.put(write.key, write.body));
      const documentId = documentStateId(write.key);
      if (documentId !== null) await pruneAndSweep(write.key, documentId, write.body);
    }
    for (const removed of Array.isArray(answer?.deletes) ? answer.deletes : []) {
      if (typeof removed === "string") await mirror("delete", removed, () => store.delete(removed));
    }
  };

  if (typeof client.collab?.replace === "function") {
    wrapped.replaceInObject = async ({ path, key, noteId, legacyEtag = null, rowEtag = null, expectedEtag, text, onlyCurrent = true, unseen = false, record = null, propertySurface, maintenanceApp, memberEdit = null }) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return null;
      // `sentAt` lets the object say how long the call waited before it ran (`collabReplace.js` `waited`).
      const sentAt = now();
      const answer = await client.collab.replace({
        path, key, noteId,
        ...(typeof legacyEtag === "string" && typeof rowEtag === "string" ? { legacyEtag, rowEtag } : {}),
        expectedEtag, text,
        ...(propertySurface ? { propertySurface } : {}),
        ...(maintenanceApp ? { maintenanceApp } : {}),
        ...(onlyCurrent === false ? { onlyCurrent: false } : {}),
        ...(unseen === true ? { unseen: true } : {}),
        ...(Number.isFinite(record?.at) ? { record: { at: record.at } } : {}),
        ...(memberEdit !== null && typeof memberEdit === "object" && typeof memberEdit.userId === "string" ? { memberEdit: { userId: memberEdit.userId } } : {}),
        ...withWriter(),
        sentAt,
      });
      const trip = Math.max(0, now() - sentAt);
      await copyHandedBack(answer);
      if (answer?.served === true) return { ...answer, trip };
      // Why the save ran the engine from here instead: a short code from the object, never the path.
      const reason = typeof answer?.reason === "string" && /^[a-z_]{1,32}$/.test(answer.reason) ? answer.reason : null;
      log("workspace_object_collab_not_served", { workspaceId, reason });
      // Said to the save too, with the object's time on it, so its timings show why (`tools/notes/replaceInObject.js`).
      return { served: false, reason, ...(Number.isFinite(answer?.took) ? { took: answer.took } : {}) };
    };
  }

  /**
   * A moved note's links, followed from the object's move log (`workspaceStore/moveLogCalls.js`), for the control plane's
   * repair: the client's own calls, but that what a save wrote is copied to the bucket as any other's is.
   */
  if (typeof client.links?.waiting === "function" && held.home === HOMES.OBJECT && typeof held.backfilledAt === "number") {
    wrapped.linksInObject = {
      ...client.links,
      save: async (fields) => {
        const answer = await client.links.save(fields);
        await copyHandedBack(answer);
        return answer;
      },
    };
  }

  /**
   * A live edit from the app's editor committed in the object in one call (`workspaceStore/collabReplace.js`
   * `serveCollabCommit`), handed back and copied to the bucket as a replacement is. `null` where the object does not
   * hold the note whole, and the caller commits through this store as before.
   */
  if (typeof client.collab?.commit === "function") {
    wrapped.commitInObject = async ({ path, key, noteId, documentId, update, record = null }) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return null;
      if (typeof key !== "string" || !OBJECT_NOTE_KEY.test(key)) return null;
      const sentAt = now();
      const answer = await client.collab.commit({ path, key, noteId, documentId, update, ...(Number.isFinite(record?.at) ? { record: { at: record.at } } : {}), ...withWriter(), sentAt });
      const trip = Math.max(0, now() - sentAt);
      await copyHandedBack(answer);
      if (answer?.served === true) return { ...answer, trip };
      const reason = typeof answer?.reason === "string" && /^[a-z_]{1,32}$/.test(answer.reason) ? answer.reason : null;
      log("workspace_object_collab_not_served", { workspaceId, reason });
      return { served: false, reason };
    };
  }

  /**
   * A note's Markdown and its editing history's text in one call (`workspaceStore/collabRead.js`), for `read_note` in
   * an object-home workspace the object holds whole: `{markdown, collaboration|error, took}`. `start` starts the
   * note's editing history if nothing has yet (the app's open, `live/noteReadRoute.js`). `null` when the object
   * did not serve it, and the caller reads the Markdown and the history through this store, as before.
   */
  // A fetch's read that came back beside the open (`store/readAhead.js`): its writes copied as any read's are, used or
  // not, and its answer served once, to the plain by-path read of that same path.
  let ahead = readAhead && typeof readAhead.path === "string" && readAhead.answer && typeof readAhead.answer === "object" ? readAhead : null;
  const aheadCopied = ahead === null || held.home !== HOMES.OBJECT ? null : copyHandedBack(ahead.answer);
  aheadCopied?.catch(() => {});
  if (typeof client.collab?.read === "function") {
    wrapped.readInObject = async ({ path, key, noteId, start = false, whole = false, byPath = false }) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return null;
      if (ahead !== null && byPath && start !== true && whole !== true && ahead.path === path) {
        const { answer } = ahead;
        ahead = null;
        await aheadCopied;
        const markdown = answer.markdown;
        if (answer.served === true && typeof markdown?.etag === "string" && typeof markdown.text === "string") return { ...answer, ahead: true };
        if (answer.reason === "absent") return { miss: true };
        // Anything else asks the object as before.
      }
      // Only a workspace note's own key: a Tex note's (`tex/…`) lives in Tex's store, so asking would be a wasted trip.
      // `byPath` resolves the key in the object, one call instead of a lookup and then this (`collabRead.js`).
      if (!byPath && (typeof key !== "string" || !OBJECT_NOTE_KEY.test(key))) return null;
      const answer = await client.collab.read({
        path,
        ...(byPath ? { byPath: true } : { key, noteId }),
        ...(start === true ? { start: true } : {}),
        ...(whole === true ? { whole: true } : {}),
      });
      await copyHandedBack(answer);
      const markdown = answer?.markdown;
      if (answer?.served === true && typeof markdown?.etag === "string" && typeof markdown.text === "string") return answer;
      // The row is not there. Distinct from "not served", so the caller does not look the path up again.
      if (answer?.reason === "absent") return { miss: true };
      // The row is there and kept somewhere else (a Tex note, a file): the long way, as before, and nothing to report.
      if (answer?.reason === "elsewhere") return null;
      // Why the read went the long way instead: a short code from the object, never the path.
      log("workspace_object_read_not_served", { workspaceId, reason: typeof answer?.reason === "string" ? answer.reason : null });
      return null;
    };
  }

  /**
   * Up to fifty notes read by path in one call to the workspace object (`workspaceStore/collabRead.js`
   * `serveCollabReadMany`), for `/files/read-many`, reached through every layer above as it is: each path's answer as `readInObject` gives it (the answer, `{miss:
   * true}`, or `null` for the long way), plus `{deferred: true}` for a path past `budget`. `null` when the object did
   * not serve the call, and the caller reads path by path as before.
   */
  if (typeof client.collab?.readMany === "function") {
    wrapped.readManyInObject = async ({ paths, start = false, budget = null }) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return null;
      const answer = await client.collab.readMany({ paths, ...(start === true ? { start: true } : {}), ...(Number.isFinite(budget) ? { budget } : {}) });
      if (answer?.served !== true || !Array.isArray(answer.answers)) {
        log("workspace_object_read_many_not_served", { workspaceId, reason: typeof answer?.reason === "string" ? answer.reason : null });
        return null;
      }
      const results = new Map();
      for (const one of answer.answers) {
        if (typeof one?.path !== "string") continue;
        await copyHandedBack(one);
        const markdown = one.markdown;
        if (one.served === true && typeof markdown?.etag === "string" && typeof markdown.text === "string") results.set(one.path, one);
        else if (one.reason === "absent") results.set(one.path, { miss: true });
        else if (one.reason === "deferred") results.set(one.path, { deferred: true });
        else {
          if (one.reason !== "elsewhere") log("workspace_object_read_not_served", { workspaceId, reason: typeof one.reason === "string" ? one.reason : null });
          results.set(one.path, null);
        }
      }
      return results;
    };
  }

  /**
   * A note's Markdown as its row's lookup carried it (`workspaceStore/lookupBody.js`), shaped as `get` answers it from
   * the object, for the id layer's edit (`idLayout.js` `oneWrite`). Only where `get` would read that key from the
   * object (home `object`); else `null`, and the id layer reads it with `get`.
   */
  wrapped.storedFromLookup = (key, body) => {
    if (held.home !== HOMES.OBJECT || typeof key !== "string" || !OBJECT_NOTE_KEY.test(key)) return null;
    if (body?.meta?.key !== key || typeof body.meta.etag !== "string" || typeof body.text !== "string") return null;
    return r2Shaped(body.meta, new TextEncoder().encode(body.text));
  };

  /**
   * A new note's bytes and row in one call to the workspace object (`workspaceStore/createNote.js`), for the id layer's
   * create (`idLayout.js` `keyedCreate`). `null` where the object does not serve it, and the caller puts as before.
   */
  if (typeof client.collab?.create === "function") {
    wrapped.createInObject = async ({ path, noteId, key, text, tier, at, contentType = null, checks = false }) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return null;
      const answer = await client.collab.create({ path, noteId, key, text, tier, at, ...(typeof contentType === "string" ? { contentType } : {}), ...(checks === true ? { checks: true } : {}), ...withWriter() });
      // A memo this writer may not make: refused, never put the long way (`workspaceStore/memoCheck.js`).
      if (answer?.reason === "mail_read_only") throw new MailReadOnly(answer.refused?.message);
      // Another person's delegate seat (`workspaceStore/seatCheck.js`): its own refusal, never a memo's.
      if (answer?.reason === "seat_read_only") throw new SeatReadOnly(answer.refused?.message);
      for (const write of Array.isArray(answer?.writes) ? answer.writes : []) {
        if (typeof write?.key !== "string" || typeof write.body !== "string") continue;
        await mirror("put", write.key, () => store.put(write.key, write.body, typeof contentType === "string" ? { httpMetadata: { contentType } } : {}));
      }
      if (answer?.served === true && typeof answer.etag === "string") return answer;
      // Why the note was put from here instead: a short code from the object, never the path.
      log("workspace_object_create_not_served", { workspaceId, reason: typeof answer?.reason === "string" ? answer.reason : null });
      return null;
    };
  }

  /**
   * A link's new note, made by the workspace object alone (`workspaceStore/linkedCreate.js`). Present for every
   * workspace with a door to its object; where the notes do not live there it answers `retry`, so a caller never
   * falls back to a create that could make the note twice.
   */
  if (typeof client.collab?.createLinked === "function") {
    wrapped.createLinked = async (fields) => {
      if (held.home !== HOMES.OBJECT || typeof held.backfilledAt !== "number") return { outcome: "retry", reason: "not_object" };
      // Who is pressing, from the signed-in request (`actor` above), never from what was sent.
      const who = writer();
      if (who?.userId == null) return { outcome: "retry", reason: "no_actor" };
      const answer = await client.collab.createLinked({ ...fields, actor: who.userId, ...withWriter() });
      for (const write of Array.isArray(answer?.writes) ? answer.writes : []) {
        if (typeof write?.key !== "string" || typeof write.body !== "string") continue;
        await mirror("put", write.key, () => store.put(write.key, write.body, { httpMetadata: { contentType: "text/markdown; charset=utf-8" } }));
      }
      return answer;
    };
  }

  return wrapped;
}
