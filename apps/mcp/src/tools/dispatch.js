/**
 * `callTool` — the dispatch switch from a tool name to its handler. Its
 * `case` labels are read off THIS FILE by toolArguments.test.mjs as the census
 * of every tool the gateway dispatches, so keep each one a string literal.
 */

import { toolWriteSheetRows } from "./notes/sheetRows.js";
import { rulesForMoves } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { historyWriteRefusal } from "../../../../packages/shared/src/texContract/chatHistoryPath.cjs";
import { toolDefinitions } from "./registry.js";
import { toolArchiveNote } from "./moves/archive.js";
import {
  toolCreateForm,
  toolRetractSubmission,
  toolSubmitForm,
  toolUpdateSubmission,
  toolVoteForm,
} from "./forms/tools.js";
import { toolCreateLink, toolListLinks, toolRevokeLink } from "./links.js";
import { toolReportProblem } from "./reportProblem.js";
import { toolAnswerReport } from "./answerReport.js";
import { toolFeatureFlags } from "./featureFlags.js";
import { toolSaveEmailDraft, toolSendEmail } from "./email.js";
import { toolReadEmail, toolSearchEmail } from "./emailRead.js";
import { toolListTexts, toolReadTexts, toolSearchTexts } from "./texts.js";
import { toolCalendarEvent } from "./calendarWrite.js";
import { toolGoogleChat } from "./googleChat.js";
import { toolReadGoogleChat } from "./googleChatRead.js";
import { toolForwardRule } from "./forwardRule.js";
import { toolApplyLayout, toolConnectGoogle, toolCreateWorkspace, toolInviteMember, toolJoinWorkspace } from "./workspaces.js";
import { toolDreamNow } from "./dreamNow.js";
import { toolRunModel } from "./runModel.js";
import { toolTexDev } from "../http/texDevForward.js";
import { toolExecute } from "./execute/tool.js";
import { toolFillDates } from "./fillDates.js";
import { toolProjectAuthority } from "./projectAuthority.js";
import { toolProjectIds } from "./projectIds.js";
import { toolMailArchive } from "./mailArchive.js";
import { toolConvertPages } from "./convertPages.js";
import { toolAsks } from "./asks.js";
import { toolMailPins } from "./mailPins.js";
import { toolDataSync } from "./dataSync.js";
import { toolManageMembers } from "./members.js";
import { toolManageUsername } from "./username.js";
import { toolSetArea } from "./notes/setArea.js";
import { toolRedactNote } from "./notes/redact.js";
import { toolPairDevice } from "./pairDevice.js";
import { toolTexLine } from "./texLine.js";
import { toolNotifyMe } from "./attention.js";
import { toolVaultAddLink, toolVaultList, toolVaultShareLink, toolVaultViewLink } from "./vault.js";
import { toolError, toolText } from "./results.js";
import { ControlPlaneError } from "../controlPlane/client.js";
import { failureText, logCallFailure } from "../mcp/publicError.js";
import { bareEtagArguments } from "./etagPlace.js";
import { takePartialEtags } from "./partialEtag.js";
import { readWithNamedAlike } from "./notes/namedAlike.js";
import { toolReadNotePart, wantsPart } from "./notes/readPart.js";
import { toolWriteNotePart, withoutBlankPart, writesPart } from "./notes/writePart.js";
import { toolOpenProject } from "./notes/openProject.js";
import { toolAskLead } from "./notes/askLead.js";
import { toolSeatCheck } from "./notes/seatCheck.js";
import { toolListNoteVersions, toolReadNoteVersion, toolRestoreNoteVersion } from "./notes/versions.js";
import { capBatch, capWhole } from "./notes/readCapped.js";
import { toolExistenceMasked } from "./registry.js";
import { toolSetEncryption } from "./encryption/setEncryption.js";
import { toolListChanges } from "../activity/changes.js";
import {
  toolListChannelDays,
  toolListContacts,
  toolReadChannelDay,
  toolReadContact,
} from "./communications.js";
import { toolListMeetings, toolReadMeeting } from "./meetings.js";
import { toolReadCalendar } from "./calendarRead.js";
import { toolListNotes, toolReadNote, toolReadNotes } from "./notes/read.js";
import { withSyncLine } from "../data/sync/aboutStatus.js";
import { withRoutineBrief } from "../orient/routineBrief.js";
import { toolListPlugins } from "../plugins/listPluginsTool.js";
import { toolMigrateStorageLayout } from "../notes/storage.js";
import { toolMoveFolder } from "./moves/folder.js";
import { toolMoveFolderBatch } from "./moves/keyedFolder.js";
import { toolMoveNote } from "./moves/note.js";
import { toolMoveNotes } from "./moves/notes.js";
import { botsRootRefusal } from "./notes/botsRoot.js";
import { normalizePath } from "../notes/paths.js";
import { toolOpenAiSearch, toolSearchNotes } from "./search.js";
import { toolOpenAiFetch } from "./notes/openAiFetch.js";
import { toolSearchDated } from "./searchDates.js";
import { toolGlobNotes, toolGrepNotes } from "./grepNotes.js";
import { toolRelatedNotes } from "./related.js";
import { toolOrient, toolScopeInfo } from "../orient/tool.js";
import { toolReadActivity } from "../activity/readActivity.js";
import { toolListComments } from "./commentsList.js";
import { toolReadImage } from "./readImage.js";
import { toolRenderPage } from "./renderPage.js";
import { toolReadFile } from "./readFile.js";
import { toolReadSheet } from "./readSheet.js";
import { toolRotateEncryptionKeys } from "./encryption/rotate.js";
import { toolSaveContext } from "./saveContext.js";
import { toolSetFolderVisibility, toolSetVisibility } from "./visibility.js";
import { toolWriteNote } from "./notes/write.js";
import { positionMemoryMove } from "./notes/positionMemorySave.js";
import { toolImageUploadLinks } from "../notes/imageUploads.js";
import { toolRemember } from "./notes/remember.js";
import { toolCommentNote } from "./notes/comment.js";
import { toolMailNote } from "./notes/mail.js";
import { toolReadMail } from "./notes/mailRead.js";
import { toolSearchMail } from "./notes/mailSearch.js";
import { toolSiteAction } from "./notes/site.js";
import { toolEvaluateLists } from "./evaluateLists.js";
import { toolConnectApp, toolSlackApi } from "./connectors.js";
import { toolAppChange, toolAppRead } from "./apps.js";
import { servedListingStore, TreeUnavailable } from "../tree/served.js";
import { ORIENT_NARROW_LISTING_FLAG } from "../orient/area.js";
import { ORIENT_BATCHED_READS_FLAG } from "./notes/personSeat.js";
import { CHECK_SWEEP_BEHIND_FLAG } from "../orient/lifecycleSweep.js";
import { flagOn } from "../flags.js";
import { WorkspaceBusy } from "../store/objectLookup.js";
import { withOriginalsTold } from "../notes/originalsTold.js";
import { reportOpenedNote } from "../search/quality.js";
import { firstPersonQuery } from "../search/fuse.js";
import { countAiRead } from "../search/opens.js";
import { countAiMailRead } from "../mail/reads.js";

/**
 * The tools that only list and read: their walks are answered from the Convex
 * tree (`tree/served.js`) and never from the bucket. Where the tree cannot
 * answer, the call says so ("could not be read just now") rather than listing
 * storage. A tool that writes is not in this set: the names it needs come from
 * the tree too, one at a time (`tree/names.js`, `tree/twins.js`, `moves/folder.js`).
 */
export const TREE_LISTING_TOOLS = new Set([
  "orient",
  "list_notes",
  "evaluate_lists",
  "list_meetings",
  "read_calendar",
  "list_channel_days",
  "list_contacts",
]);

/** The tools that change something, by their own annotations: each is held off a chat's history file. */
let changingTools = null;
const changes = (name) => (changingTools ??= new Set(toolDefinitions().filter((tool) => tool.annotations?.readOnlyHint !== true).map((tool) => tool.name))).has(name);

/** Every string a call names a path with, at any depth, but a note's content. */
function pathsNamed(value, found = []) {
  if (typeof value === "string") found.push(value);
  else if (Array.isArray(value)) for (const item of value) pathsNamed(item, found);
  else if (value && typeof value === "object") for (const [key, inner] of Object.entries(value)) if (key !== "content" && key !== "text") pathsNamed(inner, found);
  return found;
}

/**
 * One orient call's store with its reads batched (`ORIENT_BATCHED_READS_FLAG`): marked `orientBatchedReads` for the
 * callers that batch (`personSeat.js`, `botCards.js`, `orient/lifecycleSweep.js`), and which folder does each job
 * (`treeFacts({ask: "jobs"})`) asked once, where every area owner's seat and every bot card lookup asked it again
 * (21 times in one overview of ten person-owned areas, `test/orientBatchedReads.test.mjs`). A failed answer is not
 * remembered. The view lives for this call only.
 */
export function batchedReadsView(view) {
  const oriented = Object.assign(Object.create(view), { orientBatchedReads: true });
  if (typeof view.treeFacts === "function") {
    let jobs = null;
    const treeFacts = (request) => {
      if (request?.ask !== "jobs" || Object.keys(request).length !== 1) return view.treeFacts(request);
      jobs ??= view.treeFacts(request).catch((error) => {
        jobs = null;
        throw error;
      });
      return jobs;
    };
    // Defined, not assigned: a store below may hold `treeFacts` read-only.
    Object.defineProperty(oriented, "treeFacts", { value: treeFacts, enumerable: false, writable: false, configurable: true });
  }
  return oriented;
}

/**
 * A per-inner-call read view: deferred work is a no-op (maintenance sees a deferring host and never runs inline),
 * search marks and stored writes are hidden, search state is its own, and every sibling context opened during the
 * call gets the same read-only view.
 */
function readOnlyInnerView(store) {
  if (!store || typeof store !== "object") return store;
  const view = Object.create(store);
  const own = (name, value) => Object.defineProperty(view, name, { value, writable: true, enumerable: false, configurable: true });
  own("defer", () => {});
  own("readOnlyInner", true);
  for (const name of ["reportSearchTiming", "reportSearchOpen", "reportSearchIndexProgress", "reportFormSubmission", "put", "delete", "deleteMany", "syncRoutineAlarms"]) own(name, undefined);
  own("lastSearch", null);
  own("searchRowPending", false);
  const wrap = (opened) => (opened && typeof opened === "object" && opened.store ? { ...opened, store: readOnlyInnerView(opened.store) } : opened);
  if (typeof store.openContext === "function") own("openContext", async (...args) => wrap(await store.openContext(...args)));
  if (typeof store.openPinnedContext === "function") own("openPinnedContext", async (...args) => wrap(await store.openPinnedContext(...args)));
  return view;
}

export async function callTool(name, args, store, scope, options = {}) {
  if (options.signal?.aborted) return toolError("request aborted");
  // A part's etag (`;part`, `notes/readPart.js`) is made plain here for every tool, and a whole-note save made from one is refused.
  {
    const partial = takePartialEtags(name, args);
    if (partial.refusal) return toolError(partial.refusal);
    args = partial.args;
  }
  // A placed etag (`@name/id:version`) made bare: a routed call was checked in `session.js`; the gateway's own calls are in one store.
  args = bareEtagArguments(args);
  // A chat's history file is a view of its log, read only (`agent/historyFile.js`): nothing changes it, whoever asks.
  if (changes(name)) {
    const refusal = pathsNamed(args ?? {}).map(historyWriteRefusal).find((words) => words !== null);
    if (refusal !== undefined) return toolError(refusal);
  }
  try {
    const readOnly = options.readOnlyInner === true;
    const base = readOnly ? readOnlyInnerView(store) : store;
    const view = TREE_LISTING_TOOLS.has(name) ? servedListingStore(base, { narrow: flagOn(options.session, ORIENT_NARROW_LISTING_FLAG) }) : base;
    // One orient call's reads, batched and read once (`ORIENT_BATCHED_READS_FLAG`): marked on a view of its own, so
    // what it remembers lives only as long as this call.
    let oriented = name === "orient" && flagOn(options.session, ORIENT_BATCHED_READS_FLAG) ? batchedReadsView(view) : view;
    // A check-in waits only briefly for its lifecycle sweep; the rest finishes behind the answer (`orient/lifecycleSweep.js`).
    if (oriented !== view && !readOnly && flagOn(options.session, CHECK_SWEEP_BEHIND_FLAG)) oriented.sweepBehind = true;
    const result = await runTool(name, args, oriented, scope, options);
    // An execute inner read returns with its text alone: no open/AI/mail marks, no page-original check or other trailing work.
    if (readOnly) return result;
    if (options.signal?.aborted) return result;
    // And where the original of a converted page did not follow its note, that is said with it (`notes/originalsTold.js`).
    const answered = await withOriginalsTold(name, result, store);
    if (options.signal?.aborted) return answered;
    // A note's content handed back is an open of the search hit that named it, if one did (`search/quality.js`).
    reportOpenedNote(name, args, store, answered);
    // And one AI read of the note, counted apart from people's opens for search to rank by (`search/opens.js`).
    countAiRead(name, args, store, answered);
    // And, for a note with mail, this client's read receipt (`mail/reads.js`).
    countAiMailRead(name, args, store, answered);
    return answered;
  } catch (error) {
    if (error instanceof TreeUnavailable) return toolError(error.message);
    // The workspace's object could not answer now, and the control plane is never asked instead (`store/objectLookup.js`).
    if (error instanceof WorkspaceBusy) return toolError(error.message);
    // A control-plane call that failed under the tool: a short code for the caller, the route and status in the log.
    if (error instanceof ControlPlaneError) return toolError(failureText(logCallFailure(error, { method: "tools/call", tool: name })));
    throw error;
  }
}

/**
 * `read_note` for the gateway's own use, with the caller's privacy, outside
 * the argument-checked dispatch above: the mail footer (`mail/footer.js`)
 * reads the note a mailbox belongs to. The path comes from the control plane,
 * never from the caller.
 */
export async function readNoteForGateway(store, scope, path) {
  const privacy = await loadPrivacyState(store);
  if (privacy.error) return toolError("privacy manifest invalid");
  return toolReadNote(store, scope, privacy.rules, privacy.overrides, path);
}

/** The refusal for a move whose destination starts a folder in the bots folder that is nobody's, or null. */
async function strayBotsMove(store, scope, rules, overrides, destinations, folder = false) {
  for (const destination of destinations) {
    const refusal = await botsRootRefusal(store, scope, rules, overrides, normalizePath(destination) ?? "", { folder, verb: "moved" });
    if (refusal) return toolError(refusal);
  }
  return null;
}

/** The stateful forms and marker-writing helpers `execute` refuses inside a read-only inner call. */
const REFUSED_INNER_TOOLS = new Set(["render_page", "search_texts", "list_texts", "read_texts"]);

function readOnlyInnerRefusal(name, args) {
  if (name === "orient") {
    const stateful = args?.check === true || args?.check === "true"
      || (typeof args?.for === "string" && args.for.trim() !== "")
      || (typeof args?.about === "string" && /^for\s+/i.test(args.about.trim()))
      || args?.wait !== undefined || args?.cursor !== undefined || args?.work !== undefined
      || args?.workPage !== undefined || args?.workSnapshot !== undefined || args?.block !== undefined;
    if (stateful) return "execute runs read-only calls: orient with check, for, wait or work records state; call orient directly";
  }
  if (name === "read_note" && args?.mail !== undefined) {
    return "execute runs read-only calls: read_note with mail advances the mailbox read mark; call read_note directly for mail";
  }
  if (REFUSED_INNER_TOOLS.has(name)) {
    return `execute runs read-only calls without stored read markers: ${name} needs one; call it directly`;
  }
  return null;
}

async function runTool(name, args, store, scope, options = {}) {
  if (options.readOnlyInner) {
    const refused = readOnlyInnerRefusal(name, args);
    if (refused) return toolError(refused);
  }
  const privacy = await loadPrivacyState(store);
  if (privacy.error) {
    return toolError(
      `privacy manifest invalid; access failed closed without exposing content: ${privacy.error}`
    );
  }
  const { rules, overrides } = privacy;
  let memoryMove;
  switch (name) {
    case "execute":
      return toolExecute(store, args, options);
    case "orient":
      return toolOrient(store, scope, rules, overrides, { about: args.about, since: args.since, tools: args.tools === true, area: args.area, all: args.all === true, for: args.for, check: args.check, wait: args.wait, cursor: args.cursor, work: args.work, workPage: args.workPage, workSnapshot: args.workSnapshot, block: args.block, onAsks: options.onAsks });
    case "scope_info":
      return toolScopeInfo(store, scope, rules, overrides, args.path, args.workspaces === true);
    case "list_notes":
      return toolListNotes(store, scope, rules, overrides, args.prefix);
    case "read_note":
      if (args.mail !== undefined) return toolReadMail(store, scope, rules, overrides, args);
      // The note's recent versions, or one of them (`notes/versions.js`).
      if (args.versions === true) return toolListNoteVersions(store, scope, rules, overrides, args);
      if (args.version !== undefined) return toolReadNoteVersion(store, scope, rules, overrides, args);
      if (wantsPart(args)) return toolReadNotePart(store, scope, rules, overrides, args);
      // A model's fetch of a long note is its outline and first part unless it asks for full (`readCapped.js`).
      // An area's routine comes with its run brief after the note, never cut by the cap (`orient/routineBrief.js`), worked
      // out over the tree's listing as `orient` is: the plain store lists nothing, and the brief came back empty.
      {
        let read = await toolReadNote(store, scope, rules, overrides, args.path, { before: args.before, job: args.job });
        // A data source's about.md carries its sync status in the header (`data/sync/aboutStatus.js`).
        read = await withSyncLine(read, store);
        // A group chat's Tex is told the notes beside it named alike (`notes/namedAlike.js`).
        if (options.namedAlike === true) read = await readWithNamedAlike(read, servedListingStore(store), scope, rules, overrides);
        if (options.fetchCap === true && args.full !== true) read = capWhole(read);
        return withRoutineBrief(read, servedListingStore(store), scope, rules, overrides, args.path);
      }
    case "read_notes":
      if (options.fetchCap === true) return capBatch(await toolReadNotes(store, scope, rules, overrides, args.paths));
      return toolReadNotes(store, scope, rules, overrides, args.paths);
    case "evaluate_lists":
      return toolEvaluateLists(store, scope, rules, overrides, args.path);
    case "suggest_destination":
      if (typeof store.suggestDestination !== "function") {
        return toolError("routing suggestions are unavailable on this deployment; pick the folder yourself");
      }
      return store.suggestDestination(args);
    case "list_meetings":
      return toolListMeetings(store, scope, rules, overrides, args);
    case "read_calendar":
      return toolReadCalendar(store, scope, rules, overrides, args);
    case "read_meeting":
      return toolReadMeeting(store, scope, rules, overrides, args);
    case "list_channel_days":
      return toolListChannelDays(store, scope, rules, overrides, args);
    case "read_channel_day":
      return toolReadChannelDay(store, scope, rules, overrides, args);
    case "list_contacts":
      return toolListContacts(store, scope, rules, overrides, args);
    case "read_contact":
      return toolReadContact(store, scope, rules, overrides, args);
    case "read_file":
      return toolReadFile(store, scope, rules, overrides, args.path, args.from, args.summary ?? null);
    case "read_sheet":
      return toolReadSheet(store, scope, rules, overrides, args);
    case "read_image":
      return toolReadImage(store, scope, rules, overrides, args);
    case "render_page":
      return toolRenderPage(store, args);
    case "write_note":
      // An owner taking words out of a note for good: its text, then its earlier versions (`notes/redact.js`).
      if (args.redact !== undefined) return toolRedactNote(store, scope, rules, overrides, args);
      if (args.site !== undefined) return toolSiteAction(store, args, { scope, rules, overrides });
      if (args.upload !== undefined) return toolImageUploadLinks(store, args);
      // A sheet's rows, changed in its text and saved as a note's save is (`sheetRows.js`).
      if (args.rows !== undefined) return toolWriteSheetRows(store, scope, rules, overrides, args, options.noteWrite);
      if (args.comment !== undefined) return toolCommentNote(store, scope, rules, overrides, args);
      if (args.mail !== undefined) return toolMailNote(store, scope, rules, overrides, args, options.session);
      // A new tracked project in one call (`notes/openProject.js`, projects/project-tracking-gate).
      if (args.open_project !== undefined) return toolOpenProject(store, scope, rules, overrides, args, options.noteWrite);
      // A project's step checked by a fresh subagent for the seat it names (`notes/seatCheck.js`).
      if (args.seat_check !== undefined) return toolSeatCheck(store, scope, rules, overrides, args, options.noteWrite);
      // A stuck bot's question, for its lead or a stand-in (`notes/askLead.js`).
      if (args.ask_lead !== undefined) return toolAskLead(store, scope, rules, overrides, args, options.noteWrite);
      // One of the note's recent versions put back, as a new save (`notes/versions.js`).
      if (args.restore !== undefined) return toolRestoreNoteVersion(store, scope, rules, overrides, args, options.noteWrite);
      // One section, or find-and-replace edits: the gateway builds the whole text and saves it as below (`writePart.js`).
      args = withoutBlankPart(args);
      if (writesPart(args)) return toolWriteNotePart(store, scope, rules, overrides, args, options.noteWrite);
      // From a tool call, so a save that would remove most of a note is checked (`partialEtag.js`).
      return toolWriteNote(store, scope, rules, overrides, args, { ...options.noteWrite, guardShrink: true });
    case "remember":
      return toolRemember(store, scope, rules, overrides, args);
    case "set_visibility":
      return toolSetVisibility(store, scope, rules, overrides, args);
    case "set_encryption":
      return toolSetEncryption(store, scope, rules, overrides, args);
    // Owner-only, and masked exactly like an invented tool name for every
    // other caller — the same idiom `docs/decisions/encryption.md` already
    // uses for a team-tier read of a private encrypted note ("byte-identical
    // to a path that never existed"), applied here to a *tool* rather than a
    // path. There is no key export here: the owner removed it on 2026-10-08,
    // and its name now gets the default's `unknown tool` like any other.
    case "rotate_encryption_keys":
      if (toolExistenceMasked(name, scope)) return toolError(`unknown tool: ${name}`);
      return toolRotateEncryptionKeys(store, scope);
    case "set_folder_visibility":
      return toolSetFolderVisibility(store, scope, args);
    case "search":
      return toolOpenAiSearch(store, scope, rules, overrides, args.query, args.args?.prefix);
    case "fetch":
      return toolOpenAiFetch(store, scope, rules, overrides, args.id);
    case "search_notes":
      // Exact lines, or note paths by pattern, in this one workspace (`grepNotes.js`).
      if (typeof args.grep === "string") return toolGrepNotes(store, scope, rules, overrides, args, { markPrivate: options.markPrivate === true });
      if (typeof args.glob === "string") return toolGlobNotes(store, scope, rules, overrides, args, { markPrivate: options.markPrivate === true });
      // Agent mail's messages (`notes/mailSearch.js`).
      if (args.mail === true) return toolSearchMail(store, scope, rules, overrides, args);
      // A range of days: what the notes say is on each, across workspaces (`searchDates.js`).
      if (args.from !== undefined || args.to !== undefined) return toolSearchDated(store, scope, rules, overrides, args);
      // `boost` ranks a named workspace's hits up and never filters (`search.js`). `asker_text` is reduced here to one
      // fact, whether the person's own words are first person (`firstPersonQuery`), so their text never enters the
      // search, its step logs or its counted row (SUPA-212 W4).
      return toolSearchNotes(store, scope, rules, overrides, args.query, args.prefix, {
        boost: typeof args.boost === "string" ? args.boost : undefined,
        askerFirstPerson: firstPersonQuery(args.asker_text),
        markPrivate: options.markPrivate === true,
      });
    case "related_notes":
      return toolRelatedNotes(store, scope, rules, overrides, args);
    // A move is judged without a bot's own folder (`privacy/engine.js` `rulesForMoves`): it reads what is private there,
    // and moving that to a team folder would publish it.
    case "archive_note":
      // A position's records move only for whoever may write them (`positionMemorySave.js`), here and in every move.
      if ((memoryMove = await positionMemoryMove(store, [args.path]))) return toolError(memoryMove.refusal);
      return toolArchiveNote(store, scope, rulesForMoves(rules), overrides, args.path, args.expected_etag);
    // A move may not start a folder in the bots folder that is nobody's (`notes/botsRoot.js`).
    case "move_note":
      if ((memoryMove = await positionMemoryMove(store, [args.source, args.destination]))) return toolError(memoryMove.refusal);
      return (
        (await strayBotsMove(store, scope, rules, overrides, [args.destination])) ??
        toolMoveNote(store, scope, rulesForMoves(rules), overrides, args.source, args.destination, args.expected_source_etag)
      );
    case "move_notes":
      if ((memoryMove = await positionMemoryMove(store, Array.isArray(args.moves) ? args.moves.flatMap((move) => [move?.source, move?.destination]) : [])))
        return toolError(memoryMove.refusal);
      return (
        (await strayBotsMove(store, scope, rules, overrides, Array.isArray(args.moves) ? args.moves.map((move) => move?.destination) : [])) ??
        (args.dry_run === true
          ? toolMoveNotes(store, scope, rulesForMoves(rules), overrides, args.moves, true)
          : toolMoveNotes(store, scope, rulesForMoves(rules), overrides, args.moves, false))
      );
    case "move_folder":
      if ((memoryMove = await positionMemoryMove(store, [args.source, args.destination]))) return toolError(memoryMove.refusal);
      return (
        (await strayBotsMove(store, scope, rules, overrides, [args.destination], true)) ??
        (args.dry_run === true
          ? toolMoveFolder(store, scope, rulesForMoves(rules), overrides, args.source, args.destination, true)
          : toolMoveFolder(store, scope, rulesForMoves(rules), overrides, args.source, args.destination, false))
      );
    // A list's folders in one object transaction (`moveItems.js`): only the gateway's own fan-out asks it.
    case "move_folders":
      if (options.folderBatch !== true) return toolError(`unknown tool: ${name}`);
      if ((memoryMove = await positionMemoryMove(store, Array.isArray(args.moves) ? args.moves.flatMap((move) => [move?.source, move?.destination]) : [])))
        return toolError(memoryMove.refusal);
      return (
        (await strayBotsMove(store, scope, rules, overrides, Array.isArray(args.moves) ? args.moves.map((move) => move?.destination) : [], true)) ??
        toolMoveFolderBatch(store, scope, rulesForMoves(rules), overrides, args.moves)
      );
    // `archive_chat` is the name this tool shipped under, and a client holding
    // a cached tool list is still calling it. It is no longer *listed* — the
    // rename is the point — but refusing it would drop sessions on the floor
    // for every connection made before this deploy.
    case "archive_chat":
    case "save_context":
      return toolSaveContext(store, scope, rules, overrides, args);
    case "list_changes":
      return toolListChanges(store, scope, rules, overrides, args.limit, { reads: args.reads === true });
    case "read_activity":
      return toolReadActivity(store, scope, rules, overrides, args);
    case "list_comments":
      return toolListComments(store, args);
    case "migrate_storage_layout":
      if (toolExistenceMasked(name, scope)) return toolError(`unknown tool: ${name}`);
      return toolMigrateStorageLayout(store, scope, args);
    case "create_link":
      return toolCreateLink(store, scope, args);
    case "vault_list":
      return toolVaultList(store, args);
    case "vault_add_link":
      return toolVaultAddLink(store, args);
    case "vault_share_link":
      return toolVaultShareLink(store, args);
    case "vault_view_link":
      return toolVaultViewLink(store, args);
    case "report_problem":
      return toolReportProblem(store, args);
    case "answer_report":
      return toolAnswerReport(store, args);
    case "feature_flags":
      return toolFeatureFlags(store, args);
    case "send_email":
      return toolSendEmail(store, args);
    case "save_email_draft":
      return toolSaveEmailDraft(store, args);
    case "search_email":
      return toolSearchEmail(store, scope, rules, overrides, args);
    case "read_email":
      return toolReadEmail(store, args);
    case "search_texts":
      return toolSearchTexts(store, args);
    case "list_texts":
      return toolListTexts(store, args);
    case "read_texts":
      return toolReadTexts(store, args);
    case "calendar_event":
      return toolCalendarEvent(store, args);
    case "read_google_chat":
      return toolReadGoogleChat(store, args);
    case "google_chat":
      return toolGoogleChat(store, args);
    case "forward_rule":
      return toolForwardRule(store, args);
    case "create_workspace":
      return toolCreateWorkspace(store, args);
    case "apply_layout":
      return toolApplyLayout(store, args);
    case "connect_google":
      return toolConnectGoogle(store, args);
    case "connect_app":
      return toolConnectApp(store, args);
    case "slack_api":
      return toolSlackApi(store, args);
    case "app_read":
      return toolAppRead(store, args);
    case "app_change":
      return toolAppChange(store, args);
    case "invite_member":
      return toolInviteMember(store, args);
    case "join_workspace":
      return toolJoinWorkspace(store, args);
    case "manage_members":
      // The routed caller's session, for this turn's egress ledger (`tools/session.js`), as `data_sync` gets it.
      return toolManageMembers(store, args, options.session);
    case "manage_username":
      // The routed caller's session too: its client, its ledger and whether this is an approved replay.
      return toolManageUsername(store, args, options.session);
    case "dream_now":
      return toolDreamNow(store, scope);
    case "run_model":
      return toolRunModel(store, args);
    case "tex_dev":
      return toolTexDev(store, args);
    case "fill_dates":
      return toolFillDates(store, scope, args);
    case "project_authority":
      return toolProjectAuthority(options.session, store, args);
    case "project_ids":
      return toolProjectIds(store, scope, args, rules, overrides);
    case "convert_pages":
      return toolConvertPages(store, scope, rules, overrides, args);
    case "mail_archive":
      return toolMailArchive(store, scope, rules, overrides, args);
    case "asks":
      return toolAsks(store, scope, rules, overrides, args, options.session);
    case "mail_pins":
      return toolMailPins(store, scope, rules, overrides, args);
    case "data_sync":
      // The routed caller's session (`tools/session.js` passes it for this tool only), never a caller's own `options.session`.
      return toolDataSync(store, args, options.session);
    case "set_area":
      // The routed caller's session too, for `bot_run` (`botRunner/mcpAct.js`) and `run_routine` (`routineRunNow.js`).
      return toolSetArea(store, scope, rules, overrides, args, options.session);
    case "pair_device":
      return toolPairDevice(store, args);
    case "tex_line":
      // **The person's own, from a connection they trusted with their own
      // context.** `PRIVATE_TIER_ONLY_TOOLS` keeps the name out of this
      // connection's listing, and that list is a listing filter: every other
      // name in it has a second gate of its own, in the control plane
      // (`notify_me`, the link tools, the mail and texts reads) or as a
      // `scope !== "private"` line here (`list_plugins`, and the two masked
      // key tools). This one had neither, and nothing downstream supplies it:
      // the gateway decides nothing, `store.texLine` forwards whatever grant
      // the connection arrived on, and the control plane's `/agent-texts/own-line`
      // answers any live grant — by design, since it is asked for the caller's
      // own number and not for a developer check.
      //
      // So a team-tier connection — `context:write` without `context:private`,
      // which the ordinary write gate lets through because this tool writes —
      // could read which Tex answers the person's texts and move their live
      // line to staging Tex, texting their chat a notice on the way. Tex's
      // roster narrows who that succeeds for; it is not the tier gate, it is
      // in another repository, and this one cannot see it.
      if (scope !== "private") {
        return toolError("moving your 1:1 with Tex is the context owner's, from a connection with private access. Ask the owner.");
      }
      return toolTexLine(store, args);
    case "notify_me":
      return toolNotifyMe(store, scope, rules, overrides, args);
    case "list_links":
      return toolListLinks(store, scope);
    case "revoke_link":
      return toolRevokeLink(store, scope, args);
    case "create_form":
      return toolCreateForm(store, scope, rules, overrides, args);
    case "submit_form":
      return toolSubmitForm(store, scope, rules, overrides, args);
    case "update_submission":
      return toolUpdateSubmission(store, scope, rules, overrides, args);
    case "retract_submission":
      return toolRetractSubmission(store, scope, rules, overrides, args);
    case "vote_form":
      return toolVoteForm(store, scope, rules, overrides, args);
    case "list_plugins":
      // **The owner's, like the note census.** `.obsidian/` sits outside the
      // privacy manifest's reach, and `isPlumbing` hides every dot-segment from
      // `read_note`, `list_notes` and search for every role — so this is the
      // only read path into that prefix, and it was open at the lowest read
      // tier because this line passed the store and not the scope.
      //
      // What that handed a plain `member` of somebody else's context: every
      // plugin's id, name, version and author, which blocked internals each
      // bundle names, and up to twelve hostnames pulled out of the bundle text.
      // A count over what they cannot see, and then the list. That is the
      // reasoning `getStorageBinding` already applies to the note census, and
      // Widening who can ask, by making one connection reach every context
      // its person belongs to.
      if (scope !== "private") {
        return toolError(
          "reading this context's Obsidian plugins is the context owner's. Ask the owner.",
        );
      }
      return toolListPlugins(store);
    default:
      return toolError(`unknown tool: ${name}`);
  }
}
