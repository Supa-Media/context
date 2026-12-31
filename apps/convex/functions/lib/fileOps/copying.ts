/**
 * Copying and duplicating a note or a folder.
 *
 * Split out of `lib/fileOps.ts`, which re-exports it; that file's header holds
 * the rules every operation keeps.
 */

import { isEncryptedNote } from "../noteEncryption";
import { canSee } from "../privacy";
import { type Clearance } from "../clearance";
import {
  eligible as collaborationEligible,
  readDocument as readCollaborationDocument,
  supported as collaborationSupported,
} from "@context/collaboration";
import type { FileStore } from "./store";
import { FileOpError, notFound } from "./errors";
import { requirePath, parentOf, baseName, joinPath } from "./paths";
import { loadPrivacyState } from "./privacyState";
import { assertWritablePath } from "./writing";
import { objectBody } from "./objectBody";
import { namesInUse, duplicateName } from "./folders";
import { keysUnder, isFolder } from "./walk";
import { createAbsent, filesInTree } from "./treeChecks";
import type { MoveResult } from "./moving";
import { planCopyAccess } from "./copyAccess";
import { COPY_BATCH, copiedTextsOf } from "./copiedTexts";
import { copyPrivacy, copyTierWriter } from "./privacyRewrite";

/**
 * Copy a file or folder to an explicit destination — the "paste" half of
 * copy/paste.
 *
 * A copy follows its new folder, except where `copyAccess.ts` keeps it private or
 * refuses it. That is decided for the whole copy before anything is written, and where
 * the access rules are the tree's rows a private copy is made private before its text.
 */
export async function copyPath(
  store: FileStore,
  options: { from: string; to: string; clearance: Clearance; intoShared?: boolean },
): Promise<MoveResult> {
  const from = requirePath(options.from);
  const to = requirePath(options.to);
  // Both ends, which `movePath` has always done and this had not. `privacy.md`
  // is the access map for the whole context, and it is readable at owner scope
  // — so an owner could copy it into a shared folder and hand every member the
  // complete list of their private folders by name. Measured before this line:
  // 935 bytes of `folder_defaults` readable at team scope. The manifest is
  // `isPlumbing`, so this is the same refusal every other reserved path gets.
  assertWritablePath(from);
  assertWritablePath(to);
  if (to === from || to.startsWith(`${from}/`)) {
    throw new FileOpError("PATH_INVALID", "A folder cannot be copied inside itself.");
  }

  const state = await loadPrivacyState(store);
  if (!canSee(from, options.clearance.scope, state.rules, state.overrides, options.clearance.names)) throw notFound();

  const sourceIsFolder = await isFolder(store, from);
  // What this caller cannot see is left out and never mentioned, here or in the answer (Torvalds, 2026-12-24).
  const sources = sourceIsFolder
    ? (await keysUnder(store, from, options.clearance, state.rules, state.overrides)).keys
    : [from];
  if (sources.length === 0) throw notFound();

  const pairs = sources.map((key) => ({
    source: key,
    destination: sourceIsFolder ? `${to}${key.slice(from.length)}` : to,
  }));

  const plan = planCopyAccess(
    { from, to, folder: sourceIsFolder, pairs, clearance: options.clearance, intoShared: options.intoShared === true },
    state,
  );

  // Asked of the tree at once (`treeChecks.ts`); the write below is the truth
  // where the store can enforce a create.
  const taken = await filesInTree(store, pairs.map((pair) => pair.destination));
  for (const pair of pairs) {
    if (taken.has(pair.destination)) {
      // This message names the path back, which is safe only because the guard
      // above has established that the caller can see both the key and the
      // folder holding it. An earlier version of this comment claimed the guard
      // read "the same rules this loop reads" and that the line was therefore
      // unreachable with a hidden path. That was wrong, and instrumenting it is
      // what showed it: the guard seeds a carried exception into its override
      // map, so a note the owner had shared out of a private folder made any
      // destination pass, and this line then answered from the real manifest.
      // The folder check above is what actually closes it.
      //
      // "No test reaches it" was the evidence for the old claim, and it was the
      // wrong kind of evidence — the suite had no team-scope coverage of this
      // line at all. There is one now.
      throw new FileOpError(
        "DESTINATION_EXISTS",
        `Something already exists at ${pair.destination}.`,
      );
    }
  }

  // In a file-ruled store the rules file is rewritten after the copy instead (`copyPrivacy`).
  const onRows = state.text === null && !state.invalid;
  // Reserve every restriction before creating anything. On a refusal we cannot safely
  // roll back by name, as another writer may already have changed an earlier copy.
  if (onRows) {
    const close = copyTierWriter(store);
    for (const folder of plan.folders) await close(folder, { folder: true });
    for (const pair of pairs) if (plan.files.has(pair.destination)) await close(pair.destination);
  }

  const copied: { from: string; to: string }[] = [];
  // Notes read and not yet written. An app may give each copy an identity of its own, asked for a batch at a time.
  const texts = copiedTextsOf(store);
  const waiting: { source: string; destination: string; body: string }[] = [];
  let held = 0;
  const land = async () => {
    const batch = waiting.splice(0);
    held = 0;
    const bodies = texts === null ? null : await texts(batch.map(({ destination, body }) => ({ path: destination, content: body })));
    for (const [at, { source, destination, body }] of batch.entries()) {
      try {
        await createAbsent(store, destination, bodies?.[at] ?? body);
      } catch (error) {
        // A name the tree had not heard of yet: what was copied keeps the
        // visibility its source had, so a private note is not left on a wider rule.
        if (!onRows && copied.length > 0) await copyPrivacy(store, copied, null);
        throw error;
      }
      copied.push({ from: source, to: destination });
    }
  };
  for (const pair of pairs) {
    const object = await store.get(pair.source);
    if (object === null) throw notFound();
    if (!pair.source.toLowerCase().endsWith(".md")) {
      const { body, contentType } = await objectBody(pair.source, object);
      await createAbsent(store, pair.destination, body, contentType === undefined ? {} : { contentType });
      continue;
    }
    const sourceText = await object.text();
    let body = sourceText;
    if (collaborationSupported(store) && !isEncryptedNote(sourceText) && collaborationEligible(pair.source, sourceText)) {
      try {
        body = (await readCollaborationDocument(store, pair.source)).text;
      } catch {
        throw new FileOpError("STORAGE_UNSAFE", "This note cannot be copied safely for collaborative editing.");
      }
    }
    waiting.push({ ...pair, body });
    held += body.length;
    if (texts === null || waiting.length >= COPY_BATCH.notes || held >= COPY_BATCH.characters) await land();
  }
  if (waiting.length > 0) await land();

  if (!onRows) {
    await copyPrivacy(
      store,
      pairs.map((pair) => ({ from: pair.source, to: pair.destination })),
      sourceIsFolder ? { from, to } : null,
    );
  }

  return { from, to, paths: pairs.map((pair) => pair.destination) };
}

/** Copy beside itself under a free "… copy" name. */
export async function duplicatePath(
  store: FileStore,
  options: { path: string; clearance: Clearance; intoShared?: boolean },
): Promise<MoveResult> {
  const path = requirePath(options.path);
  const parent = parentOf(path);

  // Before the listing, not after it — and in `copyPath`'s order, which is
  // `assertWritablePath` and then `canSee`. Both of those run on this same path
  // a few lines below, so no input is accepted or refused that was not already,
  // and keeping the order keeps every refusal byte-identical too: dropping
  // `assertWritablePath` here made Duplicate the only operation in this file
  // that answered `FILE_NOT_FOUND` for a dot-prefixed path where `writeFile`,
  // `movePath`, `copyPath` and `deletePath` all answer `PATH_INVALID`.
  //
  // What changes is only what happens *before* a refusal. A caller who cannot
  // see `path` no longer causes a full walk of its parent on the strength of a
  // name they typed — and no longer reads that folder's *size* off the answer:
  // `namesInUse` refuses a walk it could not finish, so a parent too large to
  // list came back `FOLDER_TOO_LARGE` while a small one came back
  // `FILE_NOT_FOUND`, for two notes the caller could see neither of.
  assertWritablePath(path);
  const state = await loadPrivacyState(store);
  if (!canSee(path, options.clearance.scope, state.rules, state.overrides, options.clearance.names)) throw notFound();

  // Every name in use, not every name this caller can see.
  //
  // Picking from the visible siblings alone chooses a name a hidden note may
  // already hold, and `copyPath`'s guard then refuses it — so Duplicate
  // answered "that file does not exist" if and only if a private note occupied
  // the "… copy" name, and the caller could aim it by writing the name they
  // wanted to test first.
  //
  // The names read here never leave this function. What does leave is the one
  // it picks, and that still carries a bit: `x copy 2.md` where `x copy.md` was
  // free says something holds `x copy.md`. That is the residual
  // `assertDestinationsVisible` documents and `writeFile` has had all along —
  // the same caller learns as much in one write — so this removes a hard
  // refusal rather than an inference. Saying it discloses nothing would be the
  // overclaim this file has already made once.
  const taken = await namesInUse(store, parent);
  const destination = joinPath(parent, duplicateName(baseName(path), taken));
  return await copyPath(store, { from: path, to: destination, clearance: options.clearance, intoShared: options.intoShared });
}
