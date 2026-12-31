/**
 * `archive_note` — a note moved into the context's archive root, at its own
 * path there (`Archive/Projects/launch/plan.md`), so Archive keeps the
 * workspace's shape and a taken name arrives numbered, `plan (2).md`
 * (`archiveMirror.cjs`, owner 2026-10-18). The console's archive answers the
 * same (`lib/fileOps/archiving.ts`).
 */

import { versionMatches } from "../../notes/version.js";
import { factJobs } from "../../tree/facts.js";
import { withActivityHint } from "../../live/activityHint.js";
import {
  archiveRoot,
  archiveRoots,
  canSee,
  visibilityOf,
} from "../../privacy/engine.js";
import { clearExactVisibility, persistExactVisibility } from "../../privacy/state.js";
import {
  clearExactVisibilityIfAbsent,
  deleteCreatedDestination,
  referencesLine,
  retireMovedSource,
} from "../../moves/objects.js";
import {
  eligible as collaborationEligible,
  supported as collaborationSupported,
  moveDocument as moveCollaborationDocument,
  readDocument as readCollaborationDocument,
} from "@context/collaboration";
import { collaborationHead } from "../../live/collaborationHttp.js";
import { deleteWithLegacyFallback, getWithLegacyFallback } from "../../storageLayout.js";
import { insideArchive } from "../sessionArchive.js";
import { isEncryptedNote } from "../../encryption.js";
import { normalizePath } from "../../notes/paths.js";
import { archiveDestination, firstFreePath } from "../../../../../packages/shared/src/archiveMirror.cjs";
import { probeWithLegacyFallback } from "../../notes/storage.js";
import { recordChange } from "../../activity/record.js";
import { recordForwarding } from "../../forwarding.js";
import { remapIcons } from "../../../../../packages/shared/src/folderIcons.cjs";
import { rewriteReferencesAfterMove } from "./references.js";
import { destinationRefusal } from "./destination.js";
import { toolError, toolText, writePermissionError } from "../results.js";
import { botsTotalRefusal } from "../botsTotalGuard.js";
import { rowVersionOf, startKeyedNoteMove } from "./queuedFolder.js";
import { phase } from "../../mcp/phase.js";
import { ARCHIVE_REFUSALS, objectServesMoves, startObjectMove } from "./objectMove.js";

const ARCHIVE_TAKEN = "conflict: archive destination already exists";
const NO_ARCHIVE =
  "this context has no archive folder — its layout is its owner's, and archiving must " +
  "not invent one. Use move_note to the folder this context keeps inactive material in " +
  "(orient and the front page state its conventions), or ask the owner to add an " +
  "archive rule to privacy.md (`archive` or `4-archive`, for example).";

/**
 * An archive made in the workspace's object in one trip (`objectMove.js`, `archive` in place of a destination): the
 * object judges the note, finds the Archive, names the first free destination and moves it. Nothing here reads the
 * note's text or editing history. `null` where the object leaves it to the way below.
 */
async function archiveInObject(store, scope, rules, overrides, path, expectedEtag, refuse, wholeFolder = false) {
  const version = await phase(store, "archive_version", () => rowVersionOf(store, path, expectedEtag));
  if (version.conflict) return refuse(toolError("conflict: the note changed since you read it; re-read and retry"));
  return startObjectMove(store, scope, path, null, version.etag, {
    kind: "note",
    action: "archive_note",
    privacy: { rules, overrides },
    wholeFolder,
    archive: { root: archiveRoot(rules) ?? null, roots: archiveRoots(rules) },
    onCode: (code) =>
      code === "NO_ARCHIVE" ? toolError(NO_ARCHIVE)
      : code === "ARCHIVED" ? toolText("already archived")
      : code === "HIDDEN_DESTINATION" ? writePermissionError("archive destination")
      : code === "TAKEN" ? toolError(ARCHIVE_TAKEN)
      : undefined,
  });
}

export async function toolArchiveNote(store, scope, rules, overrides, pathArg, expectedEtag, wholeFolder = false) {
  const path = normalizePath(pathArg);
  if (!path) return toolError("invalid path");
  const capRefusal = botsTotalRefusal(store, [path]);
  if (capRefusal) return toolError(capRefusal);
  // Both questions asked, then decided — `toolReadNote` argues it in full. It
  // stays ahead of the archive-root resolution below on purpose: a note this
  // caller may not see is "not found", never the sentence about whether this
  // context keeps an archive folder. The cost of saying so is now the same
  // either way, and a note that is simply absent is told it is absent rather
  // than told about the layout.
  const seen = canSee(path, scope, rules, overrides);
  if (!seen) {
    await probeWithLegacyFallback(store, path);
    return toolError("not found");
  }
  // A workspace whose notes live in its object archives there, and the object's move says itself whether the note is
  // there (`NOT_FOUND`), so the probe is not a trip of its own on the way: it is asked only before a refusal below,
  // which must still say "not found" for a note that is absent. Elsewhere it is asked beside the archive folder's job.
  const objectAsked = objectServesMoves(store, scope);
  let probed = objectAsked ? null : probeWithLegacyFallback(store, path);
  const present = () => (probed ??= probeWithLegacyFallback(store, path));
  /** A refusal decided before the move, said only of a note that is there. */
  const refuse = async (result) => ((await present()) ? result : toolError("not found"));
  // The object archives in one trip: it finds the folder doing the Archive's job itself and names the destination, so
  // no `jobs` ask goes first (`moveWrites.js` `archiveTo`; about 25 ms in production, 2026-11-04). A team archive with
  // no expected etag is refused below, as before.
  if (objectAsked && (scope === "private" || expectedEtag)) {
    const archived = await archiveInObject(store, scope, rules, overrides, path, expectedEtag, refuse, wholeFolder);
    if (archived !== null) return archived;
    // The object left this archive to the control plane (`DEFER`, or it could not be asked): the way below.
  }
  const jobsAsked = factJobs(store);
  if (!objectAsked && !(await present())) {
    await jobsAsked;
    return toolError("not found");
  }
  // The destination is this context's own archive, and that folder is the
  // owner's to have or not have. On a context whose manifest declares one —
  // every PARA scaffold, and every layout naming it `<n>-archive` — this works
  // as it always did. On a layout with no archive at all it used to invent
  // `4-archive`, which is the same assumption `save_context` and the connect
  // instructions were purged of: an agent "tidying up" would create a
  // top-level folder the owner deliberately did not choose, in a bucket they
  // also see in Obsidian. Refusing is honest and loses nothing: `move_note`
  // reaches whatever folder this context actually uses for inactive material,
  // and the front page says which that is.
  //
  // What was *not* honest was refusing a context that had one under another
  // number. `5-archive` is the `company` preset's, and the preset is the
  // default for a shared context, so the most common shared workspace we
  // create was told it had no archive while looking at its own.
  // The folder doing the Archive's job wins, whatever it is called now (`tree/facts.js` `factJobs`).
  const archiveJob = (await jobsAsked)?.jobs.archive ?? null;
  const roots = [...new Set([...(archiveJob ? [archiveJob] : []), ...archiveRoots(rules)])];
  const root = archiveJob ?? archiveRoot(rules);
  if (!root) {
    return refuse(toolError(NO_ARCHIVE));
  }
  // Every archive it has, not the one we would write to: a note already sitting
  // in `5-archive/` must not be moved into `4-archive/` because the resolver
  // preferred the latter.
  if (insideArchive(path, roots)) return refuse(toolText("already archived"));
  if (scope !== "private" && !expectedEtag) {
    return refuse(toolError("expected_etag is required when a team connection archives a note; read the note and retry"));
  }
  if (scope !== "private" && visibilityOf(archiveDestination(root, path), rules) !== "team") {
    return refuse(writePermissionError("archive destination"));
  }


  const obj = await getWithLegacyFallback(store, path);
  if (!obj) return toolError("not found");
  const sourceText = await obj.text();
  let collaborationBase = null;
  if (collaborationSupported(store) && !isEncryptedNote(sourceText) &&
      collaborationEligible(path, sourceText)) {
    if (store.capabilities?.conditionalDelete !== true) {
      const head = await collaborationHead(store, path);
      if (head?.status !== undefined && head.status !== "deleted") {
        return toolError("this storage cannot safely archive a collaboratively edited note");
      }
    } else {
      try {
        collaborationBase = await readCollaborationDocument(store, path);
      } catch {
        return toolError("this note cannot be archived safely right now; re-read and retry");
      }
    }
  }
  const currentEtag = collaborationBase?.etag ?? obj.etag;
  if (expectedEtag && !versionMatches(expectedEtag, { document: collaborationBase, rawEtag: obj.etag })) {
    return toolError(
      `conflict: note changed since you read it (current etag ${currentEtag}); re-read and retry`
    );
  }
  const destinationVisibility = scope === "private" ? "private" : "team";
  // The first free name, asked of the Convex tree (`tree/names.js`); the write is conditional.
  let unanswered = null;
  const dest = await firstFreePath(archiveDestination(root, path), async (candidate) => {
    if (unanswered) return false;
    const refusal = await destinationRefusal(store, candidate, ARCHIVE_TAKEN);
    // A tree that cannot answer refuses in its own words, never as a taken name, and is asked no more.
    if (refusal && refusal.content?.[0]?.text !== ARCHIVE_TAKEN) unanswered = refusal;
    if (
      refusal &&
      refusal.content?.[0]?.text === ARCHIVE_TAKEN &&
      wholeFolder &&
      store?.keyedLayout === true &&
      typeof store.startQueuedMove === "function" &&
      !canSee(candidate, scope, rules, overrides)
    ) {
      // The name is held by something this caller cannot see: the archive keeps the plain name and the hidden item
      // takes the number (`archivePath`'s whole-folder merge), as it does in the workspace object.
      return false;
    }
    return refusal !== null && !unanswered;
  });
  if (unanswered) return unanswered;
  if (dest === null) return toolError(ARCHIVE_TAKEN);

  // A keyed workspace archives the note as a row change, never as a copy (`queuedFolder.js`).
  const keyedArchive = await startKeyedNoteMove(store, scope, path, dest, expectedEtag, { rules, overrides }, { objectAsked, refusals: ARCHIVE_REFUSALS, wholeFolder, archive: wholeFolder });
  if (keyedArchive !== null) return keyedArchive;

  if (collaborationBase) {
    if (store.capabilities?.conditionalDelete !== true) {
      return toolError("this storage cannot safely archive a collaboratively edited note");
    }
    if (destinationVisibility === "private") {
      await persistExactVisibility(store, dest, "private", rules);
    }
    let moved;
    try {
      moved = await moveCollaborationDocument(store, path, dest, {
        expectedEtag: collaborationBase.etag,
      });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      // A destination the tree had not heard of yet, refused by the conditional write.
      if (code === "DESTINATION_EXISTS") return toolError("conflict: destination already exists");
      if (["CONFLICT", "BASE_MISSING", "GENERATION_MISMATCH"].includes(code)) {
        return toolError("conflict: note changed since it was read; re-read and retry");
      }
      return toolError("this note's archive transition could not finish safely; re-read it and retry");
    }
    if (destinationVisibility === "team") {
      try {
        await persistExactVisibility(store, dest, "team", rules);
      } catch {
        return toolError("archive completed, but its visibility could not be recorded; ask the owner to repair the archive rule");
      }
    }
    await clearExactVisibility(store, path);
    await recordForwarding(store, [{ from: path, to: dest, kind: "note" }]);
    await remapIcons(store, [{ from: path, to: dest }]);
    const references = await rewriteReferencesAfterMove(store, scope, rules, overrides, new Map([[path, dest]]));
    await recordChange(store, "archive_note", scope, [path, dest], {
      visibility: destinationVisibility,
      team_visible: destinationVisibility === "team",
      references: references.capped ? "not-rewritten" : references.links,
    });
    return withActivityHint(toolText(
      `archived: ${path} → ${dest}\nvisibility: ${destinationVisibility}` + referencesLine(references)
    ), { moves: [{ from: path, to: dest }] });
  }
  const body = new TextEncoder().encode(sourceText);
  if (destinationVisibility === "private") {
    await persistExactVisibility(store, dest, "private", rules);
  }
  const archived = await store.put(dest, body, { onlyIf: { absent: true } });
  if (!archived) {
    if (destinationVisibility === "private") {
      await clearExactVisibilityIfAbsent(store, dest).catch(() => {});
    }
    return toolError("conflict: archive destination was created concurrently; re-read and retry");
  }
  if (destinationVisibility === "team") {
    await persistExactVisibility(store, dest, "team", rules);
  }
  /*
    Archiving is copy-then-delete, so it is a move and it had the move's
    hazard without the move's guard: this delete was unconditional, and an edit
    landing between the read above and here was destroyed with the archived
    copy holding the older text. `retireMovedSource` closes that wherever the
    bucket can enforce either conditional, and reports "unguarded" — rather
    than a conflict — where it cannot, so a backend that could always archive
    still can.
  */
  const retired = await retireMovedSource(store, path, obj.etag);
  if (retired === "conflict") {
    await deleteCreatedDestination(store, dest, archived?.etag);
    return toolError("conflict: note changed since it was read; re-read and retry");
  }
  if (retired === "unguarded") await deleteWithLegacyFallback(store, path);
  await clearExactVisibility(store, path);
  /*
    Archiving is a move, so its links follow it. Retiring a note is not the same
    as deleting one — the note is still there, still readable, and a link that
    now points into the archive is telling the truth about where the thing went.
    The alternative is a bucket where every archive silently breaks every link
    into it, which is how people learn not to archive.
  */
  await recordForwarding(store, [{ from: path, to: dest, kind: "note" }]);
  await remapIcons(store, [{ from: path, to: dest }]);
  const references = await rewriteReferencesAfterMove(
    store,
    scope,
    rules,
    overrides,
    new Map([[path, dest]])
  );
  await recordChange(store, "archive_note", scope, [path, dest], {
    visibility: destinationVisibility,
    team_visible: destinationVisibility === "team",
    references: references.capped ? "not-rewritten" : references.links,
  });
  return withActivityHint(toolText(
    `archived: ${path} → ${dest}\nvisibility: ${destinationVisibility}` + referencesLine(references)
  ), { moves: [{ from: path, to: dest }] });
}
