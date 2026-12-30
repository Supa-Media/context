/**
 * `write_note` — create or replace one note: path and privacy checks,
 * conditional write, encryption, collaboration hand-off, and the change
 * recorded afterwards.
 */

import { replaceSelectedNote } from "../../../../../packages/sdk/identity.js";
import { shrinkRefusal } from "../partialEtag.js";
import { withActivityHint } from "../../live/activityHint.js";
import { announceCommittedToPresence, announceWriteToPresence, isConsoleActor, presenceActor } from "../../live/presence.js";
import { writerActor } from "../../live/activityBot.js";
import { byteSize, frontMatterBlock, frontmatterVisibility, normalizeVisibility, restoreOpeningDelimiter } from "../../notes/format.js";
import { clearExactVisibilityIfAbsent } from "../../moves/objects.js";
import { eligible as collaborationEligible, supported as collaborationSupported } from "@context/collaboration";
import { conflictRefusal, replaceNoteText } from "./replaceInObject.js";
import { savedMailLines } from "./mailJoinedText.js";
import { isSheetPath } from "../../sheets/csv.js";
import { isNotePath, isTextFilePath } from "../../../../../packages/shared/src/fileKinds.cjs";
import { inlineMockRefusal, recordMockMaker } from "./mockMaker.js";
import { datedForWrite, stampInputsAhead } from "../../notes/dateStamp.js";
import { effectiveVisibility, isPlumbing, overrideFor, visibilityOf } from "../../privacy/engine.js";
import { encryptedNoteRefusal, openStoredNote, sealNoteContent } from "../../notes/sealing.js";
import { ensureFormResponseFiles } from "../forms/responses.js";
import { noteBeingWritten, openNoteBeingWritten } from "./present.js";
import { isDrawingPath, parseDrawing } from "../../../../../packages/drawings/src/excalidraw.js";
import { isEncryptedNote } from "../../encryption.js";
import { isPersonalCommunicationsPath, normalizePath } from "../../notes/paths.js";
import { parseFormBlocks } from "../../forms.js";
import { placeSaveLine } from "./placeSaveLine.js";
import { isPagePath, pageProblems, pageSkillMissing, repairPage, repairedLine } from "../../pages.js";
import { persistExactVisibility, PRIVACY_CONCURRENT_ERROR, UNWRITABLE_PATH_REFUSAL, writesOneRule } from "../../privacy/state.js";
import { HOME_PRIVATE_REFUSAL, inChatHome } from "../../notes/chatHomeSeal.js";
import { projectWrittenNoteAfterResponse } from "../../search/writeProjection.js";
import { recordLifecycleActivity } from "../../workspaceStore/lifecycleActivity.js";
import { recordChange } from "../../activity/record.js";
import { shareWrittenNote } from "../links.js";
import { nameTwinRefusal } from "../../tree/twins.js";
import { alreadyThereRefusal } from "./alreadyThere.js";
import { toolError, toolText, writePermissionError } from "../results.js";
import { botsTotalRefusal } from "../botsTotalGuard.js";
import { storeNoteImages } from "../../notes/uploadedImages.js";
import { prepareAttachedImages } from "./attachedImages.js";
import { botPictureClash } from "../../notes/botPictureClash.js";
import { seatChangeRefusal } from "./personSeat.js";
import { botsRootRefusal } from "./botsRoot.js";
import { positionMemorySave } from "./positionMemorySave.js";
import { statusAdvice, statusListAhead } from "./statusList.js";
import { frontMatterChanged } from "../../activity/changes.js";
import { mailInSave } from "./writeMail.js";
import { commentsInSave, savedCommentLines } from "./writeComments.js";
import { aboutMeTooLong } from "../../../../../packages/shared/src/texContract/aboutNoteLimits.cjs";
import { isAboutNotePath, stampAboutLines } from "../../../../../packages/shared/src/texContract/aboutLines.cjs";
import { phase, phaseTook } from "../../mcp/phase.js";
import { CheckedCreateDeclined } from "../../store/idLayout.js";
import { projectIdForWrite } from "../../projects/projectIds.js";
import { positionNumberForWrite } from "../../projects/positionNumbering.js";
import { sheetWriteProblem } from "./sheetWriteProblem.js";
import { keepLifecycleComments } from "../../projects/lifecycleMigration.js";
import { lifecycleEvidenceProblem, newProjectFields, newProjectLines } from "../../projects/lifecycleOnCreate.js";
import { ownRowsProblem } from "../../projects/decisionSheet.js";
import { noInboxProblem } from "../../projects/assigneeInbox.js";
import { fillTexStarters, fillsStarters } from "../../notes/starterFill.js";
import { followMovedFolder } from "./movedFolderWrite.js";
import { ownFolderSave } from "./ownFolderWrite.js";
import { SHARE_REQUESTS, mayLeaveChecks } from "./writeSpeculation.js";

export async function toolWriteNote(writer, scope, rules, overrides, args, options = {}) {
  // A new private note may skip its own find and name checks, leaving them to the workspace object's create
  // (`speculation`): one trip where two were. Whatever that run cannot settle alone, a decline by the object or a
  // refusal reached before anything was written, is answered by the long way, from the start.
  const speculation = { allowed: options.speculate !== false, used: false, wrote: false };
  try {
    const result = await writeNote(writer, scope, rules, overrides, args, options, speculation);
    if (!speculation.used || speculation.wrote || result?.isError !== true) return result;
  } catch (error) {
    if (!(error instanceof CheckedCreateDeclined)) throw error;
  }
  return await writeNote(writer, scope, rules, overrides, args, options, { allowed: false, used: false, wrote: false });
}

async function writeNote(writer, scope, rules, overrides, args, options, speculation) {
  let store = writer;
  const path = normalizePath(args.path);
  let content = args.content;
  const expectedEtag = args.expected_etag;
  const sheet = isSheetPath(path);
  if (!path || !isTextFilePath(path)) return toolError("invalid path (must end in .md, .csv for a sheet, or .html for a mock): pass the note's full path");
  if (typeof content !== "string") return toolError("content must be a string: call it again with the note's Markdown as text.");
  // An inline live mock over 50 KB belongs in its own .html file; the refusal names that one call (`htmlMocks.cjs`).
  const mockRefusal = isNotePath(path) ? inlineMockRefusal(content) : null;
  if (mockRefusal) return toolError(mockRefusal);
  const invalidSheet = sheet && sheetWriteProblem(args, content);
  if (invalidSheet) return toolError(invalidSheet);
  if (isPlumbing(path)) return toolError("that path is reserved: pick another path outside Context's own files"); const capRefusal = botsTotalRefusal(store, [path]); if (capRefusal) return toolError(capRefusal);
  // Tex's memory of the person has a hard size (owner, 2026-10-14), from every writer.
  const tooLong = aboutMeTooLong(path, content);
  if (tooLong) return toolError(tooLong);
  if (isPersonalCommunicationsPath(path) && store.actor?.workspaceKind === "shared") {
    return toolError("personal communications can only be synced to a personal workspace: write it there, without context, instead.");
  }
  /*
   * A DRAWING IS NEVER OVERWRITTEN WITH TEXT.
   *
   * `read_note` returns a drawing as a *description* — see `toolReadNote` —
   * which creates a failure mode that did not exist before it: a client that
   * reads a note, edits a line and writes the whole thing back would replace
   * somebody's diagram with a paragraph about the diagram, and the only copy of
   * those elements is the file it just destroyed. That is exactly the
   * data-loss shape `docs/decisions/plugins.md` refuses ("a file we do
   * not parse is still a file we do not corrupt"), arriving through the gateway
   * instead of through a tidy-up.
   *
   * So a write to a `.excalidraw.md` path must itself be a drawing. The test is
   * "does this parse as one", not "is the caller trusted" or "did the caller
   * pass a flag": a real drawing written by a real editor passes it, and text
   * that only describes one cannot. Creating a new drawing through the gateway
   * is still allowed — it just has to carry a payload.
   *
   * Before the etag check on purpose. A caller who is about to destroy a
   * drawing should be told that, not told their etag is stale.
   */
  if (isDrawingPath(path)) {
    const incoming = parseDrawing(content, path);
    if (incoming.unreadable === "missing") {
      return toolError(
        "that path holds an Excalidraw drawing, and this content carries no drawing payload. " +
          "read_note returns a drawing as a description, not as its source — writing that back " +
          "would replace the drawing with text. Edit it in Excalidraw or Obsidian instead."
      );
    }
  }
  /*
   * A FORM BLOCK THAT DOES NOT PARSE IS REFUSED AT THE WRITE, NOT AT THE READ.
   *
   * The read-time parse still fails closed — that is what protects a note
   * hand-edited in Obsidian, which never comes through here. This is the other
   * half, and it is the cheap half: an author working through the gateway is
   * told which line is wrong while they still have the text in front of them,
   * instead of discovering it when somebody's submission is refused.
   *
   * Before the write, and before anything is looked up: a note is never stored
   * carrying a form nobody can use.
   */
  const formBlocks = parseFormBlocks(content);
  const brokenForm = formBlocks.find((block) => block.error);
  if (brokenForm) {
    return toolError(
      `the form block at line ${brokenForm.line} is not valid: ${brokenForm.error}. ` +
        "Fix it or remove it — a note is not saved with a form that cannot be used."
    );
  }
  // A `.page.md` note is checked the same way: a block an agent got wrong (a
  // chart with no numbers, a choice of one) is told while the text is in hand.
  // Only a caller who read the page design skill as it is now writes one (`pageSkill.js`); a slip is fixed (`repairPage`).
  const checksPage = isPagePath(path) && options.pageAsWritten !== true; // `tools/convertPages.js` saves it as it is.
  const repaired = checksPage && pageSkillMissing(content) === null ? repairPage(content) : { content, fixed: [] };
  content = repaired.content;
  const pageRefusal = checksPage ? pageSkillMissing(content) ?? pageProblems(content) : null;
  if (pageRefusal) return toolError(pageRefusal);
  // Any override that is not `team` is a destination a team connection may not
  // write, and `!== "team"` rather than `=== "private"` is the whole of it.
  // With only two tiers those were the same test; with a group rule they are
  // not, and the gap was a privilege escalation: a note the owner had scoped
  // to a group, sitting in a `team` folder and not yet created, passed this
  // check and the `!existing` check below (which reads the FOLDER default),
  // was written by a team connection, and `persistExactVisibility` then
  // replaced the owner's group rule with `team`. `undefined` is spelled out
  // because "no override at all" must keep falling through to the folder.
  const pathOverride = overrideFor(overrides, path);
  // Refused here rather than left to `persistExactVisibility`'s backstop, which
  // throws — and a throw reaches the client as a protocol error instead of a
  // refusal it can read and act on.
  if (!writesOneRule(path)) return toolError(UNWRITABLE_PATH_REFUSAL);
  const strayRoot = expectedEtag === undefined && path.includes("bots/") ? await botsRootRefusal(store, scope, rules, overrides, path, { content }) : null;
  if (strayRoot) return toolError(strayRoot);
  // A position's records are written by whoever acts for it in the chart now, and signed (`positionMemorySave.js`).
  const memory = await positionMemorySave(store, path, content);
  if (memory?.refusal) return toolError(memory.refusal);
  if (memory) content = memory.content;

  // From here the note's row is looked up once for the whole save (`oneWrite`, `store/idLayout.js`): the find, the
  // load, the engine's note id and the save itself each asked it again before. A refusal above touches no store.
  if (typeof writer?.oneWrite === "function") store = writer.oneWrite(writer);
  // A save that brings no version is most likely a new note: its row and its name check are asked now, beside the
  // find, instead of one after another (each is a trip to the workspace object). Nothing is decided from either
  // before the checks below run, and the name check reads only what this caller can see (`tree/twins.js`).
  // Only for a private connection: a team connection's refusal of a held-back destination must cost what every other
  // such refusal costs (`privacyGroups.test.mjs`), and work started ahead of it would end at different points.
  const creating = expectedEtag === undefined;
  // Left to the object's create: nothing is asked here, and the note is taken to be new until the put says otherwise.
  const leaving = speculation.allowed && creating && mayLeaveChecks(store, scope, path, args, options);
  speculation.used = leaving;
  const ahead = creating && scope === "private" && !leaving;
  if (ahead && typeof store.warm === "function") store.warm(path);
  const twinAsked = ahead ? nameTwinRefusal(store, scope, rules, overrides, path).catch(() => null) : null;
  // What a date stamp reads (the note's dates from the object and, where it keeps no fresh zone, the owner's zone from
  // the control plane), asked now beside the find and read only at the stamp (`notes/dateStamp.js` `stampInputsAhead`).
  // Reads only, for a private connection as the name check above, and never where the object's create is left the checks.
  const stamp = !sheet && !options.selectedPath; // A property patch must leave every other field intact.
  const stampAsked = scope === "private" && stamp && !leaving ? stampInputsAhead(store, path, content) : null;
  // Whether it exists, from the tree; the note itself is opened only once
  // every check below has passed (`present.js`).
  const found = leaving ? { exists: false } : await phase(store, "write_find", () => noteBeingWritten(store, path, { editing: !creating }));
  if (found.refusal) return toolError(found.refusal);
  const exists = found.exists;
  // A new note under a top-level folder that has since moved is saved where the folder went (`movedFolderWrite.js`).
  const followed = exists ? null : await followMovedFolder(store, path, options, (to, more) => toolWriteNote(writer, scope, rules, overrides, { ...args, path: to }, { ...options, ...more }));
  if (followed) return followed;
  const inheritedVisibility = visibilityOf(path, rules);
  const existingVisibility = exists
    ? effectiveVisibility(path, rules, overrides)
    : null;
  const requestedVisibility = normalizeVisibility(args.visibility);
  if (requestedVisibility && !["private", "team"].includes(requestedVisibility)) {
    return toolError("visibility must be private or team: call it again with one of those, or leave it out.");
  }
  // Beneath a chat's home the seal is the access (`notes/chatHomeSeal.js`): no row there is set, so a narrower one is
  // refused before anything is written rather than after.
  const sealedHome = inChatHome(store, path);
  if (sealedHome && requestedVisibility === "private") return toolError(HOME_PRIVATE_REFUSAL);

  /*
   * ONE REFUSAL ABOUT THIS DESTINATION, AT ONE COST.
   *
   * `writePermissionError` ends with "No private-path information is disclosed
   * by this error". That sentence is the specification, and three things had to
   * change for it to be true.
   *
   * **The caller's own request is answered separately, and only it.** A team
   * connection that ASKED for `private` is told exactly that — they chose the
   * value, so saying it back infers nothing about storage. Every other reason
   * this destination is closed collapses into one message below.
   *
   * That split is the fix. The private-content sentence used to be reached on
   * `desiredVisibility`, which falls back to `existingVisibility` — so it fired
   * for a caller who asked for nothing, purely because a note was **there** and
   * not team-visible, while the identical path with nothing at it got the other
   * message. Two refusals, two different sentences, keyed on existence: the
   * exact inference the error text denies making, with no timing needed to read
   * it.
   *
   * **And the three reasons are now decided together, after the lookup.** An
   * exact override used to refuse from the manifest alone, before the note was
   * ever fetched — a round trip cheaper than the folder cases. An exact
   * override is written only when somebody deliberately named THAT path in
   * `privacy.md`, which a team caller cannot read, so the cheap refusal said
   * "this note was singled out". The lookup now runs for every reason, and the
   * body is the same in each.
   */
  const { ownPrivate, refusal } = ownFolderSave(scope, rules, overrides, path, { requested: requestedVisibility, share: args.share });
  if (refusal) return refusal;
  if (scope === "team" && !ownPrivate &&
    ((pathOverride !== undefined && pathOverride !== "team") ||
      (!exists && inheritedVisibility !== "team") ||
      (exists && existingVisibility !== "team"))
  ) {
    return writePermissionError("write destination");
  }

  /*
   * ASKING FOR A LINK IS ASKING FOR THE NOTE TO BE READABLE BY ITS READERS.
   *
   * A link only ever opens what the workspace can already read (non-negotiable
   * #5: a link is a wider locator, never a wider tier), and a personal
   * connection's new note defaults to private. So "make me a form and a link
   * to it" wrote a private note, asked for a link over it, and was refused —
   * reported as a 500, four retries running (2026-09-24). Every owner who
   * asked for a form through an assistant hit it.
   *
   * The owner asking for a link anyone can open has approved something wider
   * than publishing the note to their own workspace, so `share` is that
   * approval and stands in for `confirm_team_publish`. What it does NOT do is
   * override a caller who said `visibility: "private"` in the same breath:
   * that is two instructions that cannot both be true, refused before anything
   * is written, rather than a guess at which one they meant. The answers note
   * is untouched — it keeps its own visibility, which is who reads the answers.
   */
  const sharing = SHARE_REQUESTS.has(args.share);
  if (sharing && requestedVisibility === "private") {
    return toolError(
      "a link only opens what the workspace can read, and visibility=private keeps this note to " +
        "you. Drop visibility=private to publish it with the link, or drop share to keep it private."
    );
  }
  const publishedForLink =
    sharing && scope === "private" && !requestedVisibility && existingVisibility !== "team";
  /*
   * A NEW NOTE IN A SHARED WORKSPACE TAKES ITS FOLDER'S DEFAULT (owner, 2026-11-17).
   *
   * A personal connection's new note defaulted to private everywhere, so a project Tex made in a shared workspace's
   * team folder came out private, and the person's "use the folder's default" could only be remembered, never kept
   * (`docs/decisions/privacy-and-sharing/shared-folder-default.md`). In a shared workspace the folder already says who
   * reads what is put there, so a new note with no visibility asked for is given that folder's tier. Nothing wider
   * than the folder is ever chosen here, and a personal workspace keeps the private default.
   */
  const folderDefault =
    !exists && !requestedVisibility && !publishedForLink && scope === "private" &&
    store.actor?.workspaceKind === "shared" && inheritedVisibility === "team";
  const desiredVisibility = publishedForLink || folderDefault
    ? "team"
    : requestedVisibility || existingVisibility || (ownPrivate ? "private" : scope);
  // An existing note saved with no visibility asked for keeps the tier it has: `desiredVisibility` is then the
  // note's own effective visibility, so writing it would change nothing but cost a control-plane round trip on every
  // save (a median 2.1 s in production, 2026-11-02). Re-pinning it from this request's rules could also undo another
  // person's change made since they were read.
  const tierKept = exists && (!requestedVisibility || ownPrivate) && !publishedForLink;
  /*
   * Create-only callers refuse an existing note here, after visibility checks.
   *
   * A caller that probed for the note itself would be a second existence
   * oracle beside this one, answering under its own rules. This sits *after*
   * the three team-scope checks above, all of which refuse with the same
   * message whether or not anything is there — so a connection that may not
   * write here still learns nothing, and one that may was always going to be
   * told by the write.
   */
  if (options.mustCreate && exists) {
    if (options.alreadyExists) return toolError(options.alreadyExists);
    const there = await openNoteBeingWritten(store, path, found);
    return toolError(
      `that note already exists (etag ${there?.etag}). A form block is ordinary Markdown: ` +
        "read the note, add the block to its content, and save it with write — or write " +
        "the form to a path of its own."
    );
  }
  // A new note may not sit beside a twin of its name or of a folder on its
  // way: `projects/x.md` beside `Projects/` is told to write `Projects/x.md`
  // (`tree/twins.js`). Asked beside the find (`twinAsked`) and only read
  // here, after the team-scope checks; it is about what this caller can see.
  if (!exists && !leaving) {
    const twin = await phase(store, "write_names", () => twinAsked ?? nameTwinRefusal(store, scope, rules, overrides, path));
    if (twin) return toolError(twin);
  }
  // `!== "team"` on the existing side. A note held back to a group is not
  // `"private"`, so the old test called `@supa-leads` → `team` an ordinary
  // write and asked for no confirmation, while `set_visibility` gated the same
  // transition unconditionally — two tools disagreeing about one publication,
  // with the ungated one the default an agent reaches.
  const isPublishing =
    scope === "private" && desiredVisibility === "team" && (!exists || existingVisibility !== "team");
  if (isPublishing && args.confirm_team_publish !== true && !publishedForLink && !folderDefault) {
    return toolError(
      "confirmation required: publishing this note to team makes it readable by every team-access connection. Retry with confirm_team_publish=true only after explicit user approval."
    );
  }
  const declared = frontmatterVisibility(content);
  if (declared && declared !== desiredVisibility) {
    return toolError(
      `visibility mismatch: frontmatter says ${declared}, but enforced visibility would be ${desiredVisibility}. ` +
        "Frontmatter is not access control; pass the matching visibility argument."
    );
  }

  // Consume the object body once, sharing it across conflict, encryption and lifecycle checks.
  const { existing, storedBody } = await phase(store, "write_load", async () => {
    const opened = await openNoteBeingWritten(store, path, found);
    return { existing: opened, storedBody: opened ? await opened.text() : null };
  });
  if (sheet && path.endsWith("/lifecycle.csv") && storedBody && !isEncryptedNote(storedBody)) {
    content = keepLifecycleComments(storedBody, content);
    if (content === null) return toolError("Keep commented lifecycle steps and their IDs when migrating.");
  }
  const unproven = sheet ? lifecycleEvidenceProblem(path, storedBody !== null && !isEncryptedNote(storedBody) ? storedBody : null, content) : null;
  if (unproven) return toolError(unproven);
  // Rows one action alone writes: a step a seat approves (`notes/seatCheck.js`), and a lead's answers (`notes/askLead.js`).
  const undecided = sheet ? ownRowsProblem(path, storedBody !== null && !isEncryptedNote(storedBody) ? storedBody : null, content, options) : null;
  if (undecided) return toolError(undecided);
  // A project's new holder, or a new or changed open step's owner, must reach an inbox (`projects/assigneeInbox.js`, `projects/lifecycleOwners.js`).
  const ownerless = await noInboxProblem(store, path, storedBody !== null && !isEncryptedNote(storedBody) ? storedBody : null, content, { sheet });
  if (ownerless) return toolError(ownerless);
  // A tool's whole-note save that would cut a long note by more than half, as a save made from a part would (`partialEtag.js`).
  if (options.guardShrink === true && storedBody !== null && !isEncryptedNote(storedBody)) {
    const shrunk = shrinkRefusal(path, storedBody, content, args);
    if (shrunk) return toolError(shrunk);
  }
  /*
   * A REWRITE THAT DROPPED THE NOTE'S FIRST `---` IS GIVEN IT BACK.
   *
   * Only where the stored note opened with front matter and is not sealed, and
   * only for the shape `restoreOpeningDelimiter` names. Without this the note
   * silently loses every property — a project falls out of its List — and the
   * writer is never told. Said in the result, so the client learns it too.
   */
  let restoredOpening = false;
  if (!sheet && storedBody !== null && !isEncryptedNote(storedBody) && frontMatterBlock(storedBody) !== "") {
    const restored = restoreOpeningDelimiter(content);
    if (restored !== null) {
      const restoredDeclared = frontmatterVisibility(restored);
      if (restoredDeclared && restoredDeclared !== desiredVisibility) {
        return toolError(
          `visibility mismatch: frontmatter says ${restoredDeclared}, but enforced visibility would be ${desiredVisibility}. ` +
            "Frontmatter is not access control; pass the matching visibility argument."
        );
      }
      content = restored;
      restoredOpening = true;
    }
  }
  // The comments and mail a whole-note save left out or changed, put back (`writeComments.js`, `writeMail.js`).
  const commented = await commentsInSave(store, path, storedBody, content, options);
  const mailed = sheet ? { content, keptMail: false, mailPutBack: false } : await mailInSave(store, path, storedBody, commented.content, options);
  if (mailed.refusal) return toolError(mailed.refusal);
  content = mailed.content;
  // An about line says who it came from and the day it was written, dated here, never by a model (`agent/aboutLines.js`).
  if (isAboutNotePath(path) && !(storedBody !== null && isEncryptedNote(storedBody))) {
    content = stampAboutLines(content, storedBody, Date.now());
    const stampedTooLong = aboutMeTooLong(path, content);
    if (stampedTooLong) return toolError(stampedTooLong);
  }
  // Date properties the note asked for (`date created:`, `date modified:`) are filled in this same save, so the etag
  // handed back covers them and the change log gets one entry (`notes/dateStamp.js`).
  if (stamp && !(storedBody !== null && isEncryptedNote(storedBody))) {
    content = await phase(store, "write_dates", () => datedForWrite(store, path, content, storedBody, Date.now(), stampAsked));
  }
  // A project's stable id: given on its note's first save, and kept through every rewrite (`projects/projectIds.js`).
  const beforeId = content;
  if (stamp) content = await phase(store, "write_project_id", () => projectIdForWrite(store, path, content, storedBody));
  // A position's permanent number, given when its note is saved without one (`projects/positionNumbering.js`, SUPA-281).
  if (stamp) content = await phase(store, "write_position_number", () => positionNumberForWrite(store, path, content, storedBody));
  // The save that gave a project its id fills a blank owner with the writer, and writes its lifecycle once stored
  // (`projects/lifecycleOnCreate.js`).
  const newProject = !stamp ? null : await phase(store, "write_project_fields", () =>
    newProjectFields(store, path, { before: storedBody, asked: beforeId, content, as: options.as ?? args?.as ?? null, mailbox: args?.mailbox ?? null }),
  );
  if (newProject?.newProject) content = newProject.content;
  // A link anyone can open is never minted over an encrypted note
  // (`docs/decisions/encryption.md`, "Sharing"). Refused here, before the
  // implied publish above widens the note for a link that would then be
  // refused anyway.
  if (publishedForLink && args.share !== "members" && storedBody !== null && isEncryptedNote(storedBody)) {
    return toolError(
      "this note is encrypted, and a link anyone can open is never made over an encrypted note. " +
        "Nothing was written; to publish it, use set_encryption to decrypt it first."
    );
  }
  /*
   * ATTACHED IMAGES, AFTER EVERY PERMISSION CHECK AND BEFORE THE NOTE.
   *
   * Fetched and stored only once the caller is known to be allowed to write
   * here, so a refused write never made the gateway fetch anything or put
   * anything in the bucket. An encrypted note refuses them outright, as a paste
   * in the app does: its text is sealed and an image's bytes would not be.
   * Objects first, then the line — see `notes/uploadedImages.js`.
   */
  const attached = await prepareAttachedImages(store, path, content, args.images, storedBody);
  if (attached.error) return toolError(attached.error);
  content = attached.content;
  if (options.selectedPath && content !== args.content) return toolError("This save also requires changes outside the patch. Edit the note directly.");
  const clash = await botPictureClash(store, scope, rules, overrides, path, content, storedBody);
  if (clash) return toolError(clash.refusal);
  // Only the person may move their own delegate seat (`personSeat.js`, SUPA-194).
  const seatRefused = await seatChangeRefusal(store, path, content, storedBody);
  if (seatRefused) return toolError(seatRefused);
  if (attached.images.length) await storeNoteImages(store, attached.images);
  const collaborationEligibleExisting = Boolean(
    existing && collaborationSupported(store) && collaborationEligible(path, storedBody),
  );
  if (options.selectedPath && (path !== options.selectedPath || !collaborationEligibleExisting)) return toolError("conflict: read the note again.");
  if (collaborationEligibleExisting && expectedEtag === undefined) {
    const opened = await openStoredNote(store, storedBody);
    return opened.ok ? toolError(await alreadyThereRefusal(store, path, existing, opened.text)) : encryptedNoteRefusal(path);
  }
  // The folder's status list, asked while the note is saved rather than after it (`statusListAhead`): it reads other
  // notes only, and the save no longer waits in line before it (2026-11-28: obj:ws.facts p50 94 ms on 40% of writes).
  const statusList = isDrawingPath(path) ? null : statusListAhead(store, scope, rules, overrides, path, content);
  let collaborationResult = null;
  if (collaborationEligibleExisting) {
    try {
      // The opaque etag is the version the caller actually read, and it must
      // still be the note's version. Merging a whole-note write from an older
      // one kept the merge's own rules, not the person's edit: on 2026-10-28
      // an agent's rewrite from before the owner's save took the owner's words
      // out of the lines both had touched, and said it had succeeded.
      if (desiredVisibility === "private" && !sealedHome && !tierKept) {
        await phase(store, "write_tier", () => persistExactVisibility(store, path, "private", rules));
      }
      // The replacement loads the document itself and holds the etag to its generation; reading it here
      // first only to name that generation was a second whole load per write.
      const replace = options.selectedPath ? replaceSelectedNote : replaceNoteText;
      collaborationResult = await phase(store, "write_collab", () =>
        replace(store, path, { expectedEtag, onlyCurrent: true, text: content, ...(options.selectedPath ? { propertySurface: "mcp" } : {}) }),
      );
    } catch (error) {
      if (error?.code === "WRITE_BUDGET_EXCEEDED") return toolError("write_budget_exceeded: wait a minute and refresh before editing.");
      if (error?.code === "MAIL_READ_ONLY") return toolError(String(error.message)); // The object's memo check.
      if (error?.code === "CONFLICT") return toolError(await conflictRefusal(store, path, { mailOwn: options.mailOwn === true }));
      // A supported ordinary note has one write authority: the collaboration
      // engine. Do not fall back to the legacy raw put after a merge failure.
      const message = (() => {
        try {
          return error instanceof Error ? String(error.message).toLowerCase() : "";
        } catch {
          return "";
        }
      })();
      if (message.includes("update") || message.includes("invalid")) {
        return toolError("invalid collaborative update: re-read the note and write it again.");
      }
      return toolError("conflict: note changed while it was being merged; re-read and try again");
    }
  }
  if (existing) {
    if (expectedEtag && !collaborationResult && existing.etag !== expectedEtag) {
      // The conflict body is what the caller must merge into, so it is the
      // *plaintext* where the note is encrypted. Handing back an envelope would
      // be telling a client to merge its change into base64 — and then storing
      // whatever it produced.
      const opened = await openStoredNote(store, storedBody);
      if (!opened.ok) return encryptedNoteRefusal(path);
      return toolError(
        `conflict: note changed since you read it (current etag ${existing.etag}). ` +
          `Re-read, merge your change into the current content below, and write again.\n\n${opened.text}`
      );
    }
  } else if (expectedEtag) {
    return toolError("conflict: note no longer exists; write again without expected_etag to recreate it");
  }

  /*
   * WHETHER THIS WRITE IS ENCRYPTED IS DECIDED BY THE STORED OBJECT.
   *
   * Not by the submitted content, not by frontmatter, not by an argument. If
   * the note at this path is encrypted, this write is encrypted — whatever the
   * client sent, and whether or not it knows the feature exists.
   *
   * That is the one rule that stops a round trip being a downgrade. A client
   * that read plaintext and echoed it back would otherwise silently store the
   * note in the clear; a client that read an envelope it could not open would
   * otherwise store *that* as the note's new text, encrypting nothing and
   * destroying everything. `set_encryption` is the only way to change the
   * answer, and it is owner-only.
   *
   * The same discipline `write_note` already applies to visibility — "
   * frontmatter is not access control" — applied to the second thing
   * frontmatter must not be allowed to decide.
   */
  let body = collaborationResult?.text ?? content;
  if (storedBody !== null && isEncryptedNote(storedBody)) {
    const sealed = await sealNoteContent(store, content, storedBody);
    // No key, so this write cannot preserve the encryption the note already
    // has. Refusing is the only safe direction: the alternative is storing the
    // plaintext, which is the feature silently turning itself off.
    if (sealed === null) return encryptedNoteRefusal(path);
    body = sealed;
  }

  // A caller that is itself a tool (`remember`) records the change as its own
  // action, with its own details, rather than as an ordinary note write.
  const action = options.record?.action ?? (existing ? "update_note" : "create_note");
  // Tighten the ACL before content becomes visible. For team publishing, keep
  // the private ACL in place until the content write has completed.
  // A new note whose folders already make it private has nothing to write (`rowAccess.inherits`): no trip.
  const inherited = (tier) => !existing && store.rowAccess?.inherits?.(path, tier) === true;
  if (desiredVisibility === "private" && !collaborationResult && !sealedHome && !tierKept && !inherited("private")) {
    await phase(store, "write_tier", () => persistExactVisibility(store, path, "private", rules));
  }
  const put = collaborationResult
    ? { etag: collaborationResult.etag }
    : await phase(store, "write_put", () =>
        store.put(path, body, {
          onlyIf: existing
            ? { etagMatches: existing.etag }
            : { absent: true },
          // A new note's tier, so the workspace object may adopt it first (`store/objectLookup.js` adopt).
          ...(existing || sealedHome ? {} : { tier: desiredVisibility }),
          // Its find and name checks are the object's to make (`toolWriteNote`, `store/idLayout.js` `checkedCreate`).
          ...(leaving ? { checked: true } : {}),
        }),
      );
  speculation.wrote = true;
  // A new note made in the workspace object in one call says how long the object spent on it (`inside:create`).
  if (Number.isFinite(put?.took)) phaseTook(store, "create", put.took);
  // Of that, the wait for its writes to be durable (`inside:create_commit`, `workspaceStore/createNote.js`).
  if (Number.isFinite(put?.commit)) phaseTook(store, "create_commit", put.commit);
  if (!put) {
    if (!existing && desiredVisibility === "private" && !sealedHome) {
      // Remove only an ACL whose path is still absent. If another writer won
      // the create race, leaving the narrowing in place is the safe answer;
      // clearing it would publish their note after this write already lost.
      await phase(store, "write_tier", () => clearExactVisibilityIfAbsent(store, path));
    }
    return toolError(
      existing
        ? "conflict: note changed while it was being written; re-read and try again"
        : "conflict: note was created while this write was in progress; re-read and try again",
    );
  }
  // Whether the tier asked for was refused after the text was stored: the save is recorded all the same, as private.
  let tierRefused = false;
  if (desiredVisibility === "team" && !sealedHome && !tierKept && !inherited("team")) {
    try {
      await phase(store, "write_tier", () => persistExactVisibility(store, path, "team", rules));
    } catch (error) {
      if (!(error instanceof Error) || error.message !== PRIVACY_CONCURRENT_ERROR) throw error;
      tierRefused = true;
    }
  }
  const savedVisibility = tierRefused ? "private" : desiredVisibility;
  await phase(store, "write_record", () =>
    recordChange(store, action, scope, [path], {
      etag: put.etag,
      visibility: savedVisibility,
      team_visible: savedVisibility === "team",
      /*
        What the activity file needs to tell an edit from a keystroke, measured
        on the bytes that were STORED rather than on the text that was sent: for
        an encrypted note the stored form is an envelope, and comparing new
        plaintext against old ciphertext is a comparison of two different things
        that would read as a large change on every save.
      */
      content_bytes: byteSize(body),
      ...(storedBody === null ? {} : { previous_bytes: byteSize(storedBody) }),
      ...(frontMatterChanged(storedBody, body) ? { front_matter_changed: true } : {}),
      ...(typeof args.summary === "string" && args.summary.trim()
        ? { summary: args.summary }
        : {}),
      ...(options.record?.details ?? {}),
    }, { as: options.as ?? null }),
  );
  await phase(store, "write_mock_maker", () => recordMockMaker(store, { path, before: storedBody, after: body, created: !existing, as: options.as ?? args?.as ?? null }));
  await projectWrittenNoteAfterResponse(store, {
    path,
    content: body,
    version: put.etag,
    visibility: savedVisibility,
  });
  // A Tex sign-up's untouched starter notes take the person's own facts from their about note (SUPA-205).
  if (fillsStarters(path)) await phase(store, "write_starters", () => fillTexStarters(store, body).catch(() => []));
  // And anybody who has this note open right now, so an agent's write appears
  // in their editor as it lands rather than as a conflict later.
  // A bot's login is named as its bot (`live/activityBot.js`), worked out behind the response; the console is a person.
  const byConsole = isConsoleActor(store.actor);
  const caretActor = (byConsole ? presenceActor(store.actor) : writerActor(store, { path, mailbox: args?.mailbox ?? null, as: options.as ?? null })).catch(() => null);
  if (sheet) await recordLifecycleActivity([writer, scope, rules, overrides], toolWriteNote, {
    path, previous: storedBody, next: body, visibility: savedVisibility, actor: caretActor,
  }).catch(() => console.log(JSON.stringify({ event: "lifecycle_activity_append_failed" })));
  if (collaborationResult) {
    await announceCommittedToPresence(store, path, collaborationResult, byConsole ? null : caretActor);
  } else {
    await announceWriteToPresence(store, { path, noteId: put.noteId, content: body, etag: put.etag, actor: caretActor });
  }
  if (tierRefused) {
    return toolError(`saved: ${path} (etag ${put.etag}), but its visibility was not changed: who can see it was changed while this save was in progress. Read it again before asking for team.`);
  }
  // After the note is safely stored, never before: a response file for a note
  // whose own write then failed is a file referring to a form that does not
  // exist.
  const forms = formBlocks.length
    ? await phase(store, "write_forms", () => ensureFormResponseFiles(store, scope, rules, overrides, formBlocks, path))
    : { created: [], occupied: [] };
  const formLines = [
    ...forms.created.map((responses) => `response file created: ${responses}`),
    ...forms.occupied.map((detail) => `form not collecting yet: ${detail}`),
  ];
  const shareLines = await phase(store, "write_share", () => shareWrittenNote(store, path, args));
  const projectLines = newProject?.newProject
    ? await phase(store, "write_lifecycle", () => newProjectLines(store, path, { scope, rules, overrides, tier: desiredVisibility, content: body, sealed: sealedHome }))
    : [];
  // Said after the write, never instead of it: a status outside its folder's list is advice.
  const statusLine = isDrawingPath(path)
    ? null
    : await phase(store, "write_status", () => statusAdvice(store, scope, rules, overrides, path, body, statusList).catch(() => null));
  // A save under website/ says which address or part of the site it is, and that it waits for Publish; a chat's reminder, whether it is scheduled.
  const placeLine = await phase(store, "write_place", () => placeSaveLine(store, args?.path, path, body));
  // Whether this created the note, for the live map's "pops in" (`live/activityHint.js`).
  return withActivityHint(toolText(
    `written: ${path} (etag ${put.etag})\nvisibility: ${desiredVisibility}` +
      (restoredOpening
        ? "\nfront matter: the opening --- line was missing, so it was put back; the properties above it would otherwise have been lost"
        : "") +
      savedMailLines(mailed.keptMail, mailed.mailPutBack, store.explicitToolContract?.next) +
      savedCommentLines(commented.kept, options.commentDeletedWith ?? (store.explicitToolContract && "delete_comment")) +
      (publishedForLink
        ? " (published to this workspace so the link can open it; the answers note keeps its own visibility)"
        : "") +
      (attached.images.length
        ? `\n${attached.images
            .map(
              (image) =>
                `image stored: ${image.name} → ${image.leaf}` +
                (image.labelLost ? " (label not kept: only a ![alt](name) embed carries one, and this note names it in code)" : ""),
            )
            .join("\n")}`
        : "") +
      (formLines.length ? `\n${formLines.join("\n")}` : "") +
      (shareLines.length ? `\n${shareLines.join("\n")}` : "") +
      (projectLines.length ? `\n${projectLines.join("\n")}` : "") +
      (statusLine === null ? "" : `\n${statusLine}`) +
      (placeLine === null ? "" : `\n${placeLine}`) +
      repairedLine(repaired.fixed)
  ), { created: !existing });
}
