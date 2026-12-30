/**
 * Reading one note, or a batch of them, at the caller's clearance.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { isEncryptedNote } from "../noteEncryption";
import { type Visibility, canSee } from "../privacy";
import { type Clearance } from "../clearance";
import { forwardPath, readForwarding } from "../../../../mcp/src/forwarding.js";
import {
  eligible as collaborationEligible,
  readDocument as readCollaborationDocument,
  readDocumentIfStarted as readCollaborationDocumentIfStarted,
  supported as collaborationSupported,
} from "@context/collaboration";
import { MAX_NOTE_BYTES, type FileStore } from "./store";
import { type FileErrorCode, FileOpError, notFound } from "./errors";
import { requirePath } from "./paths";
import { type PrivacyState, loadPrivacyState } from "./privacyState";
import { describeFile } from "./listing";
import { byteLength } from "./writing";

/* -------------------------------------------------------------------------- */
/*                                   reading                                  */
/* -------------------------------------------------------------------------- */

export interface FileContents {
  path: string;
  text: string;
  etag: string;
  /** Provider object version, retained for mirror freshness checks. */
  rawEtag?: string;
  noteId?: string;
  /** Provider-reported last save time, when this backend supplies one. */
  updatedAt?: number;
  visibility: Visibility;
  inherited: Visibility;
  exception: boolean;
  /** `privacy.md`. The console shows it with an explanation instead of a textarea. */
  readOnly: boolean;
  /**
   * The note is stored encrypted, and this response is its ciphertext.
   *
   * The console shows a locked note rather than an editor. `readOnly` is forced
   * true beside it, which is what makes the *existing* console behave correctly
   * on a build that has never heard of this field — the same treatment
   * `privacy.md` already gets, and the reason the flag is additive rather than a
   * new mode.
   *
   * The control plane holds no key, so there is nothing here to decrypt with.
   * See `functions/lib/noteEncryption.ts` for why that is deliberate.
   */
  encrypted: boolean;
  /** Stable collaboration generation and complete Yjs base for supported notes. */
  documentId?: string;
  update?: string;
}

export async function readFile(
  store: FileStore,
  /**
   * `startsNoDocument`: a note that has no collaboration document yet is read as its Markdown, with the
   * Markdown's own version and no `documentId`, instead of starting one (as `readDocumentIfStarted`).
   */
  options: { path: string; clearance: Clearance; forward?: "never" | "onMiss"; startsNoDocument?: boolean },
): Promise<FileContents> {
  const path = requirePath(options.path);
  /*
    The note is asked for while `privacy.md` is still on its way, rather than
    after it: two bucket round trips one after the other were the first half
    of every open's wait. Nothing about the answer changes — `canSee` still
    decides before a byte of the note is returned, and a note the caller may
    not see is refused exactly as one that is missing. Only the request is
    early. A failure of this early request is caught here and the ordinary
    read below asks again, so it can never be the reason a read fails.
  */
  store = store.oneRead?.(store) ?? store;
  const early = store.get(path).catch(() => undefined);
  const state = await loadPrivacyState(store);
  if (options.forward !== "onMiss") {
    return await readVisibleFile(store, state, path, options.clearance, false, early, options.startsNoDocument === true);
  }

  /*
    A STALE ADDRESS IS FORWARDED, AFTER IT HAS MISSED AND NEVER BEFORE.

    A path means what it says *today*: if a note lives where the address
    points, that note is the answer, even when something else once lived there.
    Only an address that resolves to nothing has anything to gain from the
    forwarding ledger — which also keeps the extra GET off every successful
    read.

    A share is the one caller that needs the opposite order, because its grant
    was minted on a *note* rather than on a string. It resolves through the
    `forward` operation before it reads, for the reasons in `shares.ts`; the
    two orders are deliberately not one rule.

    The destination still goes through `readVisibleFile`, so `canSee` is
    re-asked there and a forward can never widen what a caller reaches.
  */
  try {
    return await readVisibleFile(store, state, path, options.clearance, false, early);
  } catch (error) {
    if (!(error instanceof FileOpError) || error.code !== "FILE_NOT_FOUND") throw error;
    const forwarded = forwardPath(await readForwarding(store), path);
    if (forwarded === null || forwarded === path) throw error;
    return await readVisibleFile(store, state, forwarded, options.clearance);
  }
}

/**
 * The body of `readFile`, against a manifest already loaded — so `readFiles`
 * reads a batch through exactly this, and a single read and a batched one
 * cannot come to disagree about who may see a note.
 */
async function readVisibleFile(
  store: FileStore,
  state: PrivacyState,
  path: string,
  clearance: Clearance,
  plain = false,
  /** The same `store.get(path)`, already asked; `undefined` if it failed. */
  early?: Promise<Awaited<ReturnType<FileStore["get"]>> | undefined>,
  startsNoDocument = false,
): Promise<FileContents> {
  if (!canSee(path, clearance.scope, state.rules, state.overrides, clearance.names)) throw notFound();

  const asked = early === undefined ? undefined : await early;
  const object = asked === undefined ? await store.get(path) : asked;
  if (object === null) throw notFound();

  const noteId = await store.noteIdAt?.(path);
  const described = describeFile(path, state.rules, state.overrides);
  const text = await object.text();
  // The ciphertext is returned rather than withheld: it is what is in the
  // bucket, the caller has already passed `canSee`, and the file says in its own
  // plain frontmatter what it is. What changes is that it is never editable —
  // `readOnly` is forced, so an older console that ignores `encrypted` still
  // refuses to put it in a textarea.
  const encrypted = isEncryptedNote(text);
  let collaboration: { documentId: string; update: string; text: string; etag: string; rawEtag: string } | null = null;
  if (!plain && !encrypted && collaborationSupported(store) && collaborationEligible(path, text)) {
    try {
      collaboration = startsNoDocument
        ? await readCollaborationDocumentIfStarted(store, path)
        : await readCollaborationDocument(store, path);
    } catch {
      throw new FileOpError(
        "STORAGE_UNSAFE",
        "This note cannot be opened safely for collaborative editing right now.",
      );
    }
  }
  return {
    path,
    text: collaboration?.text ?? text,
    etag: collaboration?.etag ?? object.etag,
    ...(noteId ? { noteId } : {}),
    ...(collaboration ? { rawEtag: collaboration.rawEtag } : {}),
    ...(object.uploaded instanceof Date && Number.isFinite(object.uploaded.valueOf())
      ? { updatedAt: object.uploaded.valueOf() }
      : {}),
    visibility: described.visibility,
    inherited: described.inherited,
    exception: described.exception,
    readOnly: described.readOnly || encrypted,
    encrypted,
    ...(collaboration
      ? { documentId: collaboration.documentId, update: collaboration.update }
      : {}),
  };
}

/** Paths one `readFiles` call may name. */
export const READ_BATCH_PATHS = 50;
/**
 * Note bytes one `readFiles` call may return: two of the largest note the
 * console will write. Past it the rest are deferred rather than read, so a
 * batch of big notes cannot make a response nothing can carry.
 */
export const READ_BATCH_BYTES = 2 * MAX_NOTE_BYTES;
/** Notes one `readFiles` call reads at once; see the loop there. */
export const READ_CONCURRENCY = 8;

/**
 * One path's answer in a batch.
 *
 * `read` carries exactly what `readFile` returns. `error` carries a refusal's
 * code and message — `FILE_NOT_FOUND` for a note that is missing *and* for one
 * the caller may not see, identically, because both came from `readFile`'s own
 * `notFound()`. `deferred` means the byte budget was spent before this path was
 * looked at: ask again, nothing is implied about the path.
 */
export type BatchRead =
  | { path: string; outcome: "read"; note: FileContents }
  | { path: string; outcome: "error"; code: FileErrorCode; message: string }
  | { path: string; outcome: "deferred" };

/**
 * Read several notes at once, for the offline mirror to fill itself.
 *
 * Every path goes through `readVisibleFile`, the body of `readFile`, against
 * one load of `privacy.md` — so the batch is N single reads sharing a manifest,
 * not a second privacy path. A refusal is per path and does not fail the batch:
 * one note deleted since the manifest was taken must not stop the other
 * forty-nine arriving.
 *
 * `path` on each answer echoes what was asked, so a caller can match answers
 * to requests even for a path that did not normalise. Answers come back in
 * request order.
 *
 * The budget is spent only by notes that were read, which only a visible note
 * is, and once it is spent nothing further is returned. So whether a path is
 * `deferred` turns on the sizes of notes the caller can read and never on
 * whether a hidden one exists. The first note always reads, whatever its size,
 * so every batch makes progress.
 */
export async function readFiles(
  store: FileStore,
  options: {
    paths: readonly string[];
    clearance: Clearance;
    /**
     * The Markdown as the bucket holds it, without opening each note's
     * collaboration document — one GET a note rather than about five, and no
     * document made or repaired as a side effect of looking. What a folder
     * List or Board reads: it wants front matter, which an edit accepted a
     * second ago and not yet written out can at worst be that second behind.
     * Never for a reader that will edit what it gets: its version is the
     * Markdown object's, not the document's.
     */
    plain?: boolean;
  },
): Promise<BatchRead[]> {
  if (options.paths.length > READ_BATCH_PATHS) {
    throw new FileOpError(
      "BATCH_TOO_LARGE",
      `Read at most ${READ_BATCH_PATHS} notes at a time.`,
    );
  }
  if (options.paths.length === 0) return [];

  const state = await loadPrivacyState(store);
  const results: BatchRead[] = [];
  let bytes = 0;
  let spent = false;
  /*
    Read `READ_CONCURRENCY` at a time, then settle them in request order. A
    collaboration-backed note is several bucket round trips (and four writes
    the first time its document is made), so fifty in a row outlasted the
    mirror's timeout on a phone and every sync stopped at the same batch.
    Reading a few ahead changes no answer: the budget is still applied in
    request order, a read past it is dropped as `deferred`, and a hidden path
    is refused by `canSee` before any fetch, as it always was.
  */
  store = store.oneRead?.(store) ?? store;
  const reading = new Map<string, ReturnType<typeof readVisibleFile>>();
  for (let at = 0; at < options.paths.length; at += READ_CONCURRENCY) {
    const chunk = options.paths.slice(at, at + READ_CONCURRENCY);
    const answers = spent
      ? chunk.map(() => null)
      : await Promise.all(
          chunk.map(async (requested): Promise<{ note: FileContents } | { error: FileOpError }> => {
            try {
              // The same path twice in a chunk is read once, so two reads never
              // race to make one note's collaboration document.
              let pending = reading.get(requested);
              if (!pending) {
                pending = readVisibleFile(store, state, requirePath(requested), options.clearance, options.plain === true);
                reading.set(requested, pending);
              }
              return { note: await pending };
            } catch (error) {
              // A refusal is this path's answer. Anything else is the bucket
              // failing, which is the whole batch's problem and goes up as one.
              if (!(error instanceof FileOpError)) throw error;
              return { error };
            }
          }),
        );
    chunk.forEach((requested, index) => {
      const answer = answers[index];
      if (spent || answer === null) {
        results.push({ path: requested, outcome: "deferred" });
        return;
      }
      if ("error" in answer) {
        results.push({ path: requested, outcome: "error", code: answer.error.code, message: answer.error.message });
        return;
      }
      const size = byteLength(answer.note.text);
      if (bytes > 0 && bytes + size > READ_BATCH_BYTES) {
        spent = true;
        results.push({ path: requested, outcome: "deferred" });
        return;
      }
      bytes += size;
      results.push({ path: requested, outcome: "read", note: answer.note });
    });
  }
  return results;
}
