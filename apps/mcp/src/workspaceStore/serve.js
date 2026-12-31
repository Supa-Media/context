/**
 * A workspace object's answer to one call (`workspaceStore/api.js`).
 *
 * Bucket-shaped calls (`head`, `get`, `put`, `delete`, `list`) are Tex's objects' own (`texStore/wire.js` `serveTexStore`), over the same storage.
 * The `ws.*` calls carry JSON bodies and answer JSON.
 */

import { BOT_STATE_OP, serveBotState, serveTexBots } from "./botStates.js";
import { isBotRowsOp, isOwnSpend, serveBotRows } from "./botSpend.js";
import { serveMachineCall } from "./serveMachines.js";
import { liveRowByPath } from "./rowsByPath.js";
import { canSee } from "../privacy/engine.js";
import { parsedRules } from "./parsedRules.js";
import { serveTexStore } from "../texStore/wire.js";
import { HOMES, isWorkspaceObjectKey, MAX_READ_IDS } from "./api.js";
import { AWAY } from "./hostingMark.js";
import { ACCESS_HOMES, ACCESS_OPS, AccessRowRefused } from "./access.js";
import { judgedReader } from "./members.js";
import { serveThreads } from "./sharedThreads.js";
import { membersTokensOf, setupHeldRules } from "./setupRules.js";
import { AUDIENCES, WorkspaceRowRefused } from "./rows.js";
import { changed, pathsTouched, renamedBy } from "./treeChanged.js";
import { chatRulesFrom, chatTokens } from "./chatRules.js";
import { isPersonCall, servePersonCall } from "./personServe.js";
import { isIndexCall, serveIndex } from "./serveIndexes.js";
import { serveRedMainBoxes } from "./redMainBoxes.js";
import { membersState, serveMembersCall } from "./serveMembers.js";
import { appFacts } from "../apps/bindings/facts.js";
import { admitAction } from "./sdkBudget.js";
import { tellAppsOff } from "./appsOff.js";
import { FactAskRefused, OBJECT_FACT_ASKS, OBJECT_FACT_ROW_ASKS } from "./facts.js";
import { ROW_PAGES } from "./manifest.js";
import { trashAsk } from "./trashList.js";
import { orientSurvey } from "./orientSurvey.js";
import { settledGrep } from "./grepHere.js";
import { searchSnippets } from "./searchAway.js";
import { markTokens, waitForMarks, WorkspaceMarkRefused } from "./marks.js";
import { BINDING_OPS, BindingRowRefused, serveBindingCall } from "./bindingRows.js";
import { accessCall, accessOfPush, keepPushRows } from "./serveAccess.js";
import { shareCall } from "./serveShares.js";
import { shareTokenCall } from "./shareTokens.js";
import { grantCall } from "./grantView.js";
import { isWriteOp, serveWrites } from "./serveWrites.js";
import { serveCollabRead, serveCollabReadMany } from "./collabRead.js";
import { readAhead, withReadClocks } from "./readBeside.js";
import { serveCollabCommit, serveCollabReplace } from "./collabReplace.js";
import { serveMemberFilePut } from "./memberFilePut.js";
import { blocksMemberHold, enterMemberHoldMutation, MEMBER_HOLD_OP, MEMBER_RELEASE_OP, serveMemberFileHold, serveMemberFileRelease } from "./memberHold.js";
import { serveCreateNote } from "./createNote.js";
import { serveCreateLinked } from "./linkedCreate.js";
import { withOpen } from "./sessionOpen.js";
import { folderJobs, jobPath } from "../../../../packages/shared/src/folderRoles.cjs";
import { treeRows } from "./treeRows.js";
import { absentHere, plainUnderHomes, texHomeOwner } from "./lookupMiss.js";
import { namesTaken } from "./namesTaken.js";
import { isSearchSplitOp, serveSearchSplit } from "./serveSearchSplit.js";
import { SearchAskRefused } from "./searchIndex.js";
import { MeaningAskRefused } from "./meaningIndex.js";
import { OpensRefused } from "./opens.js";
import { folderPathOf, folderVisibleAtScope, listFolderFromRows } from "./listing.js";
import { pathLookup } from "./metricsLookup.js";
import { restampRowVersions } from "./rowVersions.js";
import { isMailOp, MAIL_OPS, MailAskRefused, serveMail } from "./mailOps.js";
import { serveBotCheck, withArrival, serveBotsTold } from "./serveBotCheck.js";
import { isCommentOp, serveComments } from "./serveComments.js";
import { positionHistory } from "./positionMail.js";
import { serveOwed } from "./owedList.js";
import { servePositionMail } from "./positionConversations.js";
import { OBLIGATION_LOG_OP, ORG_LIVE_OP, serveObligations, serveOrgLive } from "./orgLive.js";
import { isRunFolderOp, serveRunFolder } from "./runFolders.js";
import { DECISION_OPS, serveDecisionCall } from "./decisionLedger.js";
import { rememberedSees } from "./rememberedSees.js";
import { loggedPush, loggedRows, loggedSnapshot, moveLogKept, stateOf, updateMoveVis, watchPush } from "./moveLog.js";
import { isLinkCall, serveMoveLinks } from "./moveLogCalls.js";

export { parsedRules };

const DECISION_CALLS = new Set(Object.values(DECISION_OPS));
const CALL = "x-tex-call";

const SCOPES = new Set(["private", "team"]);
function opOf(request) {
  try {
    return JSON.parse(decodeURIComponent(request.headers.get(CALL) ?? "null"))?.op ?? null;
  } catch {
    return null;
  }
}

/**
 * Notes by id, with the permission check in the same place as the text. A refused note and a missing one answer alike,
 * after the same storage read. No rules held means nothing is shown: the object fails closed.
 */
export async function readNotes({ rows, objects, members = null }, { ids, scope, groups, audience = "member", userId = null, chatNames = null }) {
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_READ_IDS) throw new WorkspaceRowRefused(`a read names 1 to ${MAX_READ_IDS} notes`);
  const judge = judgeFor(rows, { scope, groups, audience, userId, chatNames }, members);
  const notes = [];
  for (const id of ids) {
    const row = typeof id === "string" ? rows.byNoteId(id) : null;
    const key = row?.storageKey ?? (typeof id === "string" ? `notes/${id}.md` : null);
    const visible = judge.sees(row);
    const local = key !== null && isWorkspaceObjectKey(key);
    // Read whether or not the caller may see it, so a refusal costs what a miss costs.
    const found = local ? objects.get(key, {}) : null;
    if (!visible) notes.push({ id, found: false });
    else if (!local) notes.push({ id, found: false, elsewhere: key });
    else if (found === null || found.body === undefined) notes.push({ id, found: false });
    else {
      notes.push({
        id,
        found: true,
        path: row.path,
        etag: found.etag,
        contentType: found.httpMetadata?.contentType ?? null,
        text: new TextDecoder().decode(found.body),
      });
    }
  }
  return { notes, accessVersion: judge.accessVersion };
}

/** Who may read here: the two audiences rules are held for, and a Tex guest chat, read by the guest rules. */
const READERS = new Set([...AUDIENCES, "chat"]);

/**
 * The check every answer about a note goes through: the audience's rules (fail closed when none are held) and `canSee` over the row's path, with
 * the grant's scope and row tokens. A chat reads by the guest rules as its own names render them (`chatRules.js`); a chat with no names given sees nothing.
 */
export function judgeFor(rows, { scope, groups, audience = "member", userId = null, chatNames = null, setupRead = false, seatRun = false }, members = null, access = null) {
  if (!SCOPES.has(scope)) throw new WorkspaceRowRefused("a read needs its scope");
  if (!READERS.has(audience)) throw new WorkspaceRowRefused("not an audience");
  // Tex's setup read (`setupRules.js`): a member reading at `team` with no names, by the member rules narrowed to the
  // setup folders, whoever the texting person is. Judged by membership it saw nothing, so every lookup of a setup note
  // in a preview's pin answered "absent" (t_t3le, 2026-12-09). Only the gateway asks this, for a Tex client's door.
  if (setupRead === true) {
    if (scope !== "team" || audience !== "member" || (Array.isArray(groups) && groups.length > 0)) throw new WorkspaceRowRefused("a setup read is a member's at team with no names");
    const held = setupHeldRules(rows.rules("member"), membersTokensOf(typeof access?.judged === "function" ? access.judged() : null));
    const parsed = held === null ? null : parsedRules(held);
    const names = new Set();
    return {
      accessVersion: held?.accessVersion ?? null,
      member: false,
      clearance: parsed === null ? null : { scope, names },
      parsed,
      sees: (row) => row !== null && parsed !== null && canSee(row.path, scope, parsed.rules, parsed.overrides, names),
    };
  }
  let reader = { scope, tokens: new Set(Array.isArray(groups) ? groups.filter((group) => typeof group === "string") : []) };
  // Where this object decides access, a member's reading is judged by who is a member here (`members.js`
  // `judgedReader`): a member read that names nobody, or somebody who is not a member, sees nothing. A guest's or a
  // chat's reading is not a member's: it is judged by its own, narrower rules, for the reader the gateway resolved.
  if (audience === "member" && members !== null && members.home() === ACCESS_HOMES.OBJECT) {
    reader = typeof userId === "string" ? judgedReader(members, { userId, scope, groups, seatRun: seatRun === true }) : null;
  }
  const guestHeld = audience === "chat" ? rows.rules("guest") : null;
  const tokens = audience === "chat" ? chatTokens(chatNames) : null;
  const held = audience !== "chat" ? rows.rules(audience) : guestHeld === null || tokens === null ? null : chatRulesFrom(guestHeld, tokens);
  const parsed = held === null || reader === null ? null : parsedRules(held);
  return {
    accessVersion: held?.accessVersion ?? null,
    /** Whether the reader is the workspace's own member, not a guest or a group chat. */
    member: audience === "member" && reader !== null,
    /** The reader's scope and row tokens, and the rules as `canSee` takes them; `null` where nothing may be seen. */
    clearance: parsed === null ? null : { scope: reader.scope, names: reader.tokens },
    parsed,
    sees: parsed === null ? () => false : rememberedSees(parsed, reader),
  };
}

/** Rows by path or by note id, as the gateway's note-id lookup and resolve answer them; one it may not see is absent. */
function lookUp(rows, fields, by, members = null, access = null) {
  const asked = Array.isArray(fields[by === "path" ? "paths" : "noteIds"]) ? fields[by === "path" ? "paths" : "noteIds"] : null;
  if (asked === null || asked.length === 0 || asked.length > MAX_READ_IDS) throw new WorkspaceRowRefused(`a lookup names 1 to ${MAX_READ_IDS}`);
  const judge = judgeFor(rows, fields, members, access);
  // What may reroute a path with no row (`lookupMiss.js`): chat homes only where this object's access set says it holds
  // them, and a Tex folder only where the gateway has not said the workspace is shared.
  const sealsChats = typeof access?.sealsChats === "function" ? access.sealsChats() : null;
  const where = { chatHomes: sealsChats !== false, texFolder: fields.workspaceKind !== "shared" };
  const placing = {
    workspaceId: fields.workspaceId,
    workspaceKind: fields.workspaceKind ?? null,
    sealsChats,
    chatHomes: typeof access?.chatHomes === "function" ? access.chatHomes() : null,
    chatHome: fields.chatHome ?? null,
  };
  return {
    accessVersion: judge.accessVersion,
    rows: asked.map((value) => {
      // Several live rows for one note id: no single one is its path, so none is named (the control plane answers, as
      // it does for an id held twice). Says nothing else, and not whether any of them is one the reader may see.
      if (by === "noteId" && typeof value === "string" && rows.liveNoteIdCount(value) > 1) return { noteId: value, found: false, ambiguous: true };
      const row = typeof value === "string" ? (by === "path" ? rows.byPath(value) : rows.byNoteId(value)) : null;
      // Nothing at all at the path, and nothing reroutes it (`lookupMiss.js`): the gateway may make the note without asking.
      if (by === "path" && row === null && absentHere(rows, value, where)) return { path: value, found: false, absent: true };
      // A new note in a Tex home (a personal Tex folder, a group chat's home in the pin): kept in that Tex object,
      // placed here as the control plane would place it (`lookupMiss.js` `texHomeOwner`).
      const texHome = by === "path" && row === null ? texHomeOwner(rows, value, placing) : null;
      if (texHome !== null) return { path: value, found: false, absent: true, texHome };
      // Under the chat homes in the pin but in no home with a chat: a plain note, as the control plane places it.
      if (by === "path" && row === null && texHome === null && plainUnderHomes(value, placing) && absentHere(rows, value, { chatHomes: false, texFolder: false })) {
        return { path: value, found: false, absent: true };
      }
      if (!judge.sees(row)) return { [by === "path" ? "path" : "noteId"]: value, found: false };
      return { found: true, path: row.path, noteId: row.noteId, key: row.storageKey ?? (row.noteId ? `notes/${row.noteId}.md` : null), etag: row.etag, kind: row.kind, collaborates: row.collaborates };
    }),
  };
}

/**
 * A reader's answer, once no change is coming (`marks.js`): it waits for an open mark's push, and says
 * `behind: true` when the push is still out, so the gateway asks the control plane instead.
 */
async function settledAnswer(store, answer, writing = false) {
  // A writer's own look at the names around its change, with its own mark open: waiting for that mark is waiting for
  // itself (`lib/nodes/objectTreeStore.ts` `writing`, in the control plane).
  if (writing) return await answer();
  const behind = await waitForMarks(store.marks ?? null);
  const settled = await answer();
  return behind ? { ...settled, behind: true } : settled;
}

/**
 * One page of the control plane's tree listing: each row listed carries its body's version here, so a reader's copy
 * is not taken as changed (`rowVersions.js`). Kept between calls until anything here changes, where the deployment
 * turns that on (`treeFilesCache.js`).
 */
function treeListing(store, fields) {
  if (fields.rulesOnly === true) {
    return { served: true, supportsLevel: true, rows: [], cursor: null, rules: store.rows.rules(fields.audience ?? "member") };
  }
  const build = () => {
    // Only this page's rows are stamped: a whole-tree stamp scanned every row on every page (@supa, 2026-12-16).
    let page = store.rows.filesPage(fields);
    if (store.sql && page.rows.length > 0) {
      const paths = page.rows.map((row) => row.path);
      if (restampRowVersions(store.sql, store.rows, Date.now(), { paths }) > 0) page = store.rows.filesPage(fields);
    }
    return { served: true, ...page, rules: store.rows.rules(fields.audience ?? "member") };
  };
  const page = store.treeFiles ? store.treeFiles.listing(store, fields, build) : build();
  if (!fields.compact) return page;
  // The control plane only consumes these five fields. Keep the cached answer intact.
  const rows = page.rows.map(({ path, noteId, size, uploaded, etag }) => ({ path, noteId, size, uploaded, etag }));
  return { ...page, rows };
}

/**
 * A note facts ask (`workspaceStore/facts.js`), judged like a read: the reader's audience, scope and row tokens over
 * this object's rows and rules. Served only once the notes live here (home `object`): before that the text here may
 * be behind the bucket's, and the control plane answers.
 */
function answerFacts(store, fields) {
  const admission = fields.ask === "workspaceIndex" ? { op: "indexes", app: fields.app } : appFacts.charge(fields);
  if (admission && store.sdkBudget) {
    return store.sdkBudget.query(admission.op, fields.surface, () => readFacts(store, fields), admission);
  }
  return readFacts(store, fields);
}

function readFacts(store, fields) {
  if (!store.facts || store.rows.home() !== HOMES.OBJECT || !OBJECT_FACT_ASKS.has(fields.ask)) return { served: false };
  if (fields.ask === "appsOff") return tellAppsOff(store, fields);
  const judge = judgeFor(store.rows, fields, store.members ?? null);
  const sees = (path) => judge.sees({ path });
  // A folder is seen as the listing shows it (`folderVisibleAtScope`), over the same rules and the reader's clearance.
  const folderSees = (path) => judge.parsed !== null && folderVisibleAtScope(path, judge.clearance, judge.parsed.rules, judge.parsed.overrides);
  // Held rules nobody can judge by (no rules, or a member the object does not know) are the control plane's to answer.
  if ((fields.ask === "workspaceIndex" || fields.ask === "jobs" || fields.ask === "folderSurvey" || fields.ask === "forwarding" || fields.ask === "botCard" || fields.ask === "orgAreas") && judge.parsed === null) return { served: false };
  // The ledger is not a note fact: its copy is kept beside them (`forwardingRows.js`).
  if (fields.ask === "forwarding") return store.forwarding ? store.forwarding.answer(fields, sees, folderSees, judge) : { served: false };
  // Judged note by note: it has no folder to be seen.
  if (fields.ask === "queryNotes" && Object.hasOwn(fields, "offer")) return judge.parsed === null ? { served: false } : store.facts.queryOffer({ ...fields, stamp: store.rows.queryStamp(judge) }, sees);
  // Every other question is about a folder, and says which.
  if (fields.ask === "queryNotes" && (typeof fields.folder !== "string" || !fields.folder)) return { served: false };
  if (fields.ask === "queryNotes" && fields.matched) return judge.parsed === null ? { served: false } : store.facts.queryMatched({ ...fields, stamp: store.rows.queryStamp(judge) }, sees, folderSees);
  if (fields.ask === "queryNotes" && fields.stamp !== store.rows.queryStamp(judge)) return { served: true, error: "retry_query" };
  return store.facts[fields.ask](fields, sees, folderSees);
}

/**
 * One folder's listing for the control plane's own `list` (`ws.rows.listing`, through the door): at the clearance the
 * control plane already resolved (`scope`, its granted `groups`) and by the audience's rules, as the live tree socket
 * lists it (`treeSockets.js`). `{served: false}` where no rules are held for the audience.
 *
 * With a `reader` (the app's own ask, `ws.rows.tree` with a folder), a built-in folder's default name nobody's folder has
 * is carried to the folder doing that job, as the control plane carried it, and only where this reader may see that
 * folder: the answer then names its real path, so carrying to a hidden one would tell its name.
 */
function listingAnswer(store, fields, reader = null) {
  if (!SCOPES.has(fields.scope)) throw new WorkspaceRowRefused("a listing needs its scope");
  if (!READERS.has(fields.audience ?? "member") || fields.audience === "chat") throw new WorkspaceRowRefused("not an audience");
  let folder = folderPathOf(fields.path);
  if (folder === null) throw new WorkspaceRowRefused("not a folder path");
  const held = store.rows.rules(fields.audience ?? "member");
  if (held === null) return { served: false };
  const tree = treeRows(store.sql);
  const roots = tree.jobRows();
  const asked = folder;
  if (reader && folder !== "") {
    const jobs = folderJobs(roots.map(row => ({ path: row.path, name: row.path, top: !row.path.includes("/"), role: row.role })));
    const at = jobPath(jobs, folder);
    const parsed = at === folder ? null : parsedRules(held);
    if (parsed !== null && folderVisibleAtScope(at, reader, parsed.rules, parsed.overrides)) folder = at;
  }
  const { rows: children, more } = tree.children(folder);
  const clearance = reader ?? { scope: fields.scope, names: new Set(Array.isArray(fields.groups) ? fields.groups.filter((group) => typeof group === "string") : []) };
  const own = tree.own(folder);
  const listing = listFolderFromRows({ folder, clearance, held, children, more, own, roots, sortAt: path => tree.sortAt(path) });
  // A guessed missing path must look like a withheld sibling, even under
  // a sorted parent. Real folders keep their inherited sort.
  if (reader && !own && listing.entries.length === 0) delete listing.sort;
  return { served: true, listing, ...(folder === asked ? {} : { carriedFrom: asked }) };
}

/**
 * `store` is `{rows: workspaceRows(sql), objects: texObjects(sql), onTreeChange?}`. `onTreeChange({paths, rules})`
 * runs after a row or rules change lands (the app's live tree), and never fails the call.
 */
export async function serveWorkspaceStore(store, request, timing = {}) {
  const op = opOf(request);
  // Moving, or hosted on its owner's Mac: what is here is not to be changed (`hostingMove.js`).
  if (typeof op === "string" && store.hosting?.refuses(op)) return Response.json({ error: "refused", message: AWAY }, { status: 422 });
  if (typeof op !== "string" || !(op.startsWith("ws.") || isPersonCall(op) || isIndexCall(op))) {
    // A note's text written or removed reaches the word index by its own triggers (`searchIndex.js`).
    return serveTexStore(store.objects, request);
  }
  let fields;
  try {
    fields = JSON.parse((await request.text()) || "{}");
  } catch {
    return Response.json({ error: "bad_call" }, { status: 400 });
  }
  const { rows } = store;
  // A member's bucket sheet save is in flight under an object-issued hold: every call that can change access,
  // rows or marks waits for it (and a racing new hold is refused), so nothing narrows between its check and its put.
  let releaseHold = null;
  if (blocksMemberHold(op)) {
    releaseHold = await enterMemberHoldMutation(store);
    if (releaseHold === null) return Response.json({ busy: true }, { status: 503 });
  }
  try {
  if (isIndexCall(op) && store.sql) return serveIndex(store.sql, op, fields); // An index object is never a workspace: none pins one.
  // A person object's calls (`workspaceStore/access.js`): the personal workspace's reach, shares and connections.
  if (isPersonCall(op) && store.person) {
    const answered = await servePersonCall(store, op, fields);
    // A session asked with its store's open, where both are this object's (`sessionOpen.js`).
    return op === ACCESS_OPS.SESSION ? await withOpen(store, answered, fields) : answered;
  }
  // Write ops: the change and its mirror entry land in one transaction; they check and pin their workspace themselves (`serveWrites.js`).
  // `timing` is the object's `fetch`'s view of the call (`serveWrites.js` `timesOf`).
  if ((op === "ws.write.folderJob" || op === "ws.write.meetingMonths") && await waitForMarks(store.marks ?? null)) return Response.json({ behind: true });
  if (isWriteOp(op)) return await serveWrites(store, op, fields, undefined, undefined, timing);
  try {
    rows.pinWorkspace(fields.workspaceId);
    if (op === DECISION_OPS.INBOX || op === DECISION_OPS.OWED) {
      const judge = judgeFor(rows, fields, store.members ?? null);
      return Response.json((op === DECISION_OPS.OWED ? serveOwed : positionHistory)(store, fields, path => judge.sees({ path })));
    }
    if (DECISION_CALLS.has(op)) {
      const answer = serveDecisionCall(store.decisions, op, fields, store);
      if (fields.decisionId === "chart" && (op === DECISION_OPS.CREATE || op === DECISION_OPS.REPLACE)) {
        store.botWake?.told();
      }
      return answer;
    }
    if (op === "ws.open" && fields.runnerWorkspace) rows.runnerWorkspace(fields.runnerWorkspace);
    const membership = await serveMembersCall(store, op, fields);
    if (membership !== null) return membership;
    // The computers this workspace owns and their runs, and the person's Mac (`serveMachines.js`).
    const machine = await serveMachineCall(store, op, fields);
    if (machine !== null) return machine;
    // The sealed binding and the one call a request's store is opened from (`bindingRows.js`).
    // `ws.open` waits for an open mark like every read, and says whether one is still open (`marks.js`), so the
    // gateway need not ask the control plane whether the object is behind before a read (`store/objectBinding.js`).
    const waitStarted = Date.now();
    const behind = op === BINDING_OPS.OPEN ? await waitForMarks(store.marks ?? null) : false;
    const opened = serveBindingCall(store, op, fields, ACCESS_HOMES.OBJECT, { behind });
    // How long the open waited for a mark's push, for the gateway's log line (`sessionStore.js` `openBinding`).
    if (opened !== null && op === BINDING_OPS.OPEN && opened.ok) {
      const binding = await opened.json();
      if (!behind && binding.member === true && fields.runnerWorkspace) {
        try {
          store.bootstrapDocs?.(fields.runnerWorkspace);
        } catch {
          // Rollback leaves the next open free to retry. Never block workspace access.
          console.log(JSON.stringify({ event: "doc_bootstrap_failed" }));
        }
      }
      const read = await readAhead(store, binding, behind, fields);
      return Response.json({ ...binding, waitedMs: Date.now() - waitStarted, ...(read !== null ? { read } : {}) });
    }
    if (opened !== null) return opened;
    // The grant rows and the rules rendered from them (`serveAccess.js`).
    const access = await accessCall(store, op, fields);
    if (access !== null) return access;
    // The share reads the share links and dialog make, unfiltered (`serveShares.js`).
    const share = shareCall(store, op, fields);
    if (share !== null) return share;
    // Share links held here with only their token's hash (`shareTokens.js`).
    const shareToken = await shareTokenCall(store, op, fields);
    if (shareToken !== null) return shareToken;
    // An outsider's grant, judged here from this object's own grant rows (`grantView.js`).
    const grant = await grantCall(store, op, fields);
    if (grant !== null) return grant;
    // A note's mail, judged as a read is (`mailOps.js`).
    // Binding a connection to its bot reads no note, so it is not judged as a read is: it names no scope (2026-11-26,
    // Dev: "the workspace could not be reached" on every bind, because the read judge refused a call with no scope).
    // Comments for a reader, a mention check, Subscribe and Mute (`serveComments.js`), judged as a read is.
    if (isLinkCall(op)) return Response.json(await serveMoveLinks(store, op, fields));
    if (isCommentOp(op)) return Response.json(serveComments(store, op, fields, judgeFor(rows, fields, store.members ?? null)));
    if (isMailOp(op)) {
      const judge = op === MAIL_OPS.BIND || op === MAIL_OPS.BOUND || op === MAIL_OPS.UNBIND ? null : judgeFor(rows, fields, store.members ?? null);
      return Response.json(await serveMail(store, op, fields, judge));
    }
    // How a bot is doing, from its runner (`botStates.js`): checked against the bot's card there, and no reader's call.
    if (op === BOT_STATE_OP) return Response.json(rows.home() === HOMES.OBJECT ? serveBotState(store, fields) : { ok: true, kept: false });
    if (op?.startsWith("ws.bots.tex")) return Response.json(await serveTexBots(store, op, fields));
    if (isRunFolderOp(op)) return Response.json(serveRunFolder(store, op, fields));
    if (op === "ws.tex.threads") {
      // A pending permission change must block the mutation itself, not only its answer.
      if (await waitForMarks(store.marks ?? null)) return Response.json({ behind: true });
      return Response.json(serveThreads(store, fields, judgeFor(rows, fields, store.members ?? null)));
    }
    if (isBotRowsOp(op)) return Response.json(await settledAnswer(store, () => serveBotRows(store, op, fields, judgeFor(rows, fields, isOwnSpend(op, fields) ? null : store.members ?? null)))); // `botStores.js`, `botSpend.js`
    // An area's routines and its bots' week (`areaRoutines.js`), each path judged as a read is.
    if (op === "ws.bots.state") {
      if (store.areaRoutines === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      return Response.json({ served: true, ...store.areaRoutines.state((path) => judge.sees({ path }), undefined, { scorecards: fields.scorecards === true, feedback: fields.feedback === true }) });
    }
    if (op === ORG_LIVE_OP || op === OBLIGATION_LOG_OP) return Response.json((op === ORG_LIVE_OP ? serveOrgLive : serveObligations)(store, fields, judgeFor(rows, fields, store.members ?? null)));
    // A bot's check-in (`botInbox.js`): its time kept, and what waits for it in notes this reader may read.
    if (op === "ws.bots.check") {
      if (store.areaRoutines?.inbox === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      // Held until something new is owed when it asks to wait, with a catch-up from its cursor (`serveBotCheck.js`).
      return Response.json(withArrival(await serveBotCheck(store, fields, (path) => judge.sees({ path }), { judge }), timing));
    }
    if (op === "ws.bots.told") return Response.json(serveBotsTold(store, rows.home() === HOMES.OBJECT, fields));
    // Position mail (SUPA-234): who may act as a position, its open asks, and an ask answered by its reference.
    if (op === "ws.bots.position") {
      if (store.areaRoutines?.bots === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      const answer = servePositionMail(store.sql, store.areaRoutines.bots, fields, {
        sees: (path) => judge.sees({ path }),
        pathOf: (noteId) => rows.byNoteId(noteId)?.path ?? null,
        routing: store.orgRouting?.() ?? false,
      });
      return Response.json({ served: true, ...answer });
    }
    // A bot closes what waits for it in one note without answering there (`botInbox.js` `close`): only a note this
    // reader may read, and only for the bot the gateway found this connection bound as (`tools/notes/mail.js`).
    if (op === "ws.bots.close") {
      if (store.areaRoutines?.inbox === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      const bot = typeof fields.bot === "string" ? fields.bot.trim().slice(0, 80) : "";
      const path = typeof fields.path === "string" ? fields.path : "";
      const row = path === "" ? null : liveRowByPath(store.sql, path);
      if (bot === "" || row === null || row.kind !== "file" || !judge.sees(row)) return Response.json({ served: true, closed: 0 });
      const noteId = /^notes\/([A-Za-z0-9-]{1,128})\.md$/.exec(row.storageKey ?? "")?.[1] ?? null;
      const where = typeof fields.where === "string" ? fields.where : null;
      const reason = typeof fields.reason === "string" ? fields.reason : null;
      // Its comment items in the note close with it (`commentPings.js`).
      const comments = noteId === null || !store.commentPings ? 0 : store.commentPings.answer(bot, noteId, null);
      // A lifecycle sheet is a file (`files/<id>.csv`), so its id is the row's, not the storage key's: its asks are
      // keyed by that id (`lifecycleAsks.js`), and a close keyed by path found nothing for them (Antigravity, t_52bp).
      const sheetId = noteId ?? rows.byPath?.(row.path)?.noteId ?? null;
      const closed = store.areaRoutines.inbox.close(bot, { noteId: sheetId, note: row.path }, { where, reason });
      // A pinned lifecycle step never closes; the gateway refuses naming it (`lifecycleAsks.js` `pinnedIn`).
      const pinned = sheetId === null ? [] : (store.apps?.pinned(bot, sheetId) ?? []);
      return Response.json({ served: true, ...closed, closed: closed.closed + comments, pinned });
    }
    // A bot's kudos or critique for another bot (`botFeedback.js`): its evidence a note this reader may read, its giver
    // the bot the gateway found this connection bound as (`tools/notes/mailFeedback.js`), its recipient a bot card here.
    if (op === "ws.bots.feedback") {
      if (store.areaRoutines?.feedback === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      const path = typeof fields.path === "string" ? fields.path : "";
      const row = path === "" ? null : liveRowByPath(store.sql, path);
      if (row === null || row.kind !== "file" || !judge.sees(row)) return Response.json({ served: true, given: false, why: "invalid" });
      return Response.json({ served: true, ...store.areaRoutines.giveFeedback({ giver: fields.giver, to: fields.to, kind: fields.kind, reason: fields.reason, evidence: row.path, link: fields.link ?? null }) });
    }
    // One routine sent now (`areaRoutines.js` `runNow`), only one this reader may read: an unseen path is "no routine".
    if (op === "ws.bots.run_now") {
      if (store.areaRoutines === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      const path = typeof fields.path === "string" ? fields.path : "";
      if (path === "" || !judge.sees({ path })) return Response.json({ served: true, outcome: null });
      return Response.json({ served: true, ...store.areaRoutines.runNow(path) });
    }
    // What an app answers here (`apps/objectFacts.js`), each path judged as a read is.
    const answerOf = appFacts.op(op);
    if (answerOf !== null) {
      if (rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      let judge = null;
      return Response.json(answerOf(store.apps, fields, (path) => (judge ??= judgeFor(rows, fields, store.members ?? null)).sees({ path })));
    }
    // A CSV file saved locked: none of its text comes, and the rows kept of it go (`sheetIndex.js`).
    if (op === "ws.sheet.locked") {
      if (rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      return Response.json({ served: true, ...store.sheets?.saved({ path: fields.path, etag: fields.etag, sealed: true }) });
    }
    // The files apps declared with rows left out, and why, of those this reader may open.
    if (op === "ws.sheet.flagged") {
      if (rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const judge = judgeFor(rows, fields, store.members ?? null);
      return Response.json({ served: true, files: store.sheets?.allFlagged((path) => judge.sees({ path })) ?? [] });
    }
    if (op === "ws.form.saved" && rows.home() === HOMES.OBJECT) {
      // An app's own file, its rows kept first so an app told of the save can ask for them (`sheetIndex.js`).
      store.sheets?.saved(fields);
      appFacts.sheetSaved(store.apps, fields);
    }
    // A sheet's save and a Tex session's mark, for form wakes (`formRows.js`): only on a workspace whose notes live here.
    if (op === "ws.form.saved" || op === "ws.form.own") {
      if (store.formRows === undefined || rows.home() !== HOMES.OBJECT) {
        // A code and nothing else, so a sheet saved where no wake can run is told apart from one never handed over.
        if (op === "ws.form.saved") console.log(JSON.stringify({ event: "form_rows_wake", outcome: store.formRows === undefined ? "not_watched" : "not_home", rows: 0, batched: false }));
        return Response.json({ served: false });
      }
      return Response.json(op === "ws.form.saved" ? store.formRows.saved(fields) : store.formRows.own(fields));
    }
    // Bug report routing's plan and hand-back (`workspaceStore/bugRoutes.js`): only on a workspace whose notes live here.
    if (op === "ws.bugs.route" || op === "ws.bugs.failed" || op === "ws.bugs.holder") {
      if (store.bugRoutes === undefined || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
      const bugs = store.bugRoutes;
      return Response.json(op === "ws.bugs.route" ? bugs.plan(fields) : op === "ws.bugs.failed" ? bugs.failed(fields) : bugs.holder(fields));
    }
    // Where the red-main mail reaches each position's bot (`redMainBoxes.js`).
    if (op === "ws.redmain.boxes") return serveRedMainBoxes(store, fields.positions);
    // The search split's outbox, resync listing, read-back and access judge (SUPA-461, `serveSearchSplit.js`).
    if (isSearchSplitOp(op)) return await serveSearchSplit(store, op, fields, rows, { settledAnswer, judge: () => judgeFor(rows, fields, store.members ?? null, store.access ?? null) });
    switch (op) {
      case "ws.read": {
        const behind = await waitForMarks(store.marks ?? null);
        const answer = await readNotes(store, fields);
        return Response.json(behind ? { ...answer, behind: true } : answer);
      }
      case "ws.visible":
        return Response.json({ visible: (await readNotes(store, fields)).notes.map((note) => note.found === true || typeof note.elsewhere === "string") });
      case "ws.rows.snapshot": {
        const answer = loggedSnapshot(store, fields, () => rows.snapshot(fields));
        if (answer.swapped || fields.mode === "merge") changed(store, { paths: null, rules: false });
        return Response.json(answer);
      }
      case "ws.rows.digest":
        return Response.json(await rows.digest());
      case "ws.rows.put": {
        const rows = loggedRows(store, fields.rulesVersion);
        const paths = Array.isArray(fields.rows) ? pathsTouched(rows, fields.rows.map((row) => row?.id), fields.rows) : [];
        const renamed = renamedBy(rows, fields.rows);
        const answer = rows.put(fields.rows);
        changed(store, { paths, rules: false, renamed });
        return Response.json(answer);
      }
      case "ws.rows.remove": {
        const paths = Array.isArray(fields.ids) ? pathsTouched(rows, fields.ids) : [];
        const answer = loggedPush(store, { removed: fields.ids }, () => rows.remove(fields.ids, fields.at), fields.rulesVersion);
        changed(store, { paths, rules: false });
        return Response.json(answer);
      }
      case "ws.apply": {
        // Rows, removals and rules in one storage transaction: rules are keyed by path, so a move's rows and rules
        // must land together or the moved rows are judged by the old rules in between.
        const run = typeof store.transact === "function" ? store.transact : (work) => work();
        for (const audience of Object.keys(fields.rules ?? {})) if (!AUDIENCES.has(audience)) throw new WorkspaceRowRefused("not an audience");
        // The marks this push carries the change of: closed with its rows, never before them.
        const closing = fields.close === undefined ? [] : markTokens(fields.close);
        if (closing.length > 0 && !store.marks) throw new WorkspaceRowRefused("this object keeps no marks");
        const paths = [
          ...(Array.isArray(fields.rows) ? pathsTouched(rows, fields.rows.map((row) => row?.id), fields.rows) : []),
          ...(Array.isArray(fields.removed) ? pathsTouched(rows, fields.removed) : []),
        ];
        const renamed = renamedBy(rows, fields.rows);
        const answer = run(() => {
          // Inside this call's own transaction, so the log lands with the rows (`moveLog.js`).
          const beforeSeq = moveLogKept(store.sql) ? stateOf(store.sql, "seq") : 0;
          const { kept, removed, before } = watchPush(store.sql, fields, () => keepPushRows(store, fields));
          const rules = {};
          // Rules at or below a version this object minted were rendered before its own access write reached the control
          // plane: never taken, or a late push would undo that write (`accessWrite.js`).
          const minted = store.access?.minted() ?? null;
          for (const [audience, held] of Object.entries(fields.rules ?? {})) {
            rules[audience] = minted !== null && Number(held?.accessVersion) <= minted ? { kept: false, accessVersion: minted } : rows.putRules(held, audience);
          }
          const access = accessOfPush(store, fields, rules, before);
          updateMoveVis(store.sql, beforeSeq + 1);
          const closed = closing.length > 0 ? store.marks.close(closing).closed : 0;
          return { kept, removed, rules, ...(access !== null ? { access } : {}), ...(closing.length > 0 ? { closed } : {}) };
        });
        changed(store, { paths, rules: Object.values(answer.rules).some((rule) => rule.kept), renamed });
        if (answer.access?.asks) await store.mirrorSoon();
        return Response.json(answer);
      }
      case "ws.rows.lookup":
        // An edit's lookup carries its note's Markdown, a metrics ask's its sheets and their notes (`metricsLookup.js`): this reader's only.
        return Response.json(await settledAnswer(store, () => pathLookup(store, fields, { judgeFor, answerFacts, lookUp })));
      case "ws.rows.resolve":
        return Response.json(await settledAnswer(store, () => lookUp(rows, fields, "noteId", store.members ?? null)));
      case "ws.rows.names":
        // A writer's "is that name taken?", unfiltered (`namesTaken.js`); before the notes live here, the control plane's.
        if (rows.home() !== HOMES.OBJECT || !store.sql) return Response.json({ served: false });
        return Response.json(await settledAnswer(store, () => namesTaken(rows, store.sql, fields)));
      case "ws.facts":
        if (fields.ask === "appAction") return Response.json(admitAction(store.sdkBudget, fields));
        if (fields.ask === "queryNotes" && store.sdkBudget) {
          return Response.json(await settledAnswer(store, () => store.sdkBudget.query("facts", fields.surface, repeat => answerFacts(store, { ...fields, repeat }), fields.query)));
        }
        return Response.json(await settledAnswer(store, () => answerFacts(store, fields)));
      case "ws.orient.survey":
        // `orient`'s map of this workspace for one reader, drawn here (`orientSurvey.js`): the listing and the facts it
        // takes are this object's own `ws.rows.manifest` and `ws.facts`, judged the same way.
        if (!store.facts || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(
          await settledAnswer(store, () => orientSurvey(rows, judgeFor(rows, fields, store.members ?? null), (request) => answerFacts(store, { ...fields, ...request })))
        );
      case "ws.grep":
        // `search` with `grep`, over this object's own notes for one reader (`grepHere.js`).
        if (!store.objects || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(await settledAnswer(store, () => settledGrep(store, () => judgeFor(rows, fields, store.members ?? null), fields)));
      case "ws.search":
        // The gateway's search, over this object's own word index (`searchIndex.js`); its `canSee` filters the rows.
        if (!store.search || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(store.search.search(fields.asks));
      case "ws.opens.record":
        // One open of a note: a person's in the app (from the control plane) or an AI client's read (`opens.js`).
        if (!store.opens || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json({ served: true, ...store.opens.record(fields) });
      case "ws.opens.of":
        // How often the notes a search found were opened: the asker's own, everyone's, AI clients' (`opens.js`).
        if (!store.opens || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json({ served: true, ...store.opens.of(fields) });
      case "ws.search.build": {
        if (!store.search || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        const waiting = store.search.catchUp();
        return Response.json({ served: waiting !== null, waiting });
      }
      case "ws.meaning.query":
        // The gateway's search by meaning, over this object's own index (`meaningIndex.js`); its `canSee` filters it.
        if (!store.meaning || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(store.meaning.query(fields.vector, { tiers: fields.tiers ?? null, topK: fields.topK ?? undefined, prefix: fields.prefix ?? "" }));
      case "ws.meaning.warm":
        // A search that has just started: the index read into memory ahead of its query (`meaningIndex.js` `warm`).
        if (!store.meaning || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(store.meaning.warm());
      case "ws.meaning.build": {
        if (!store.meaning || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        let built;
        try {
          built = await store.meaning.catchUp();
        } catch (error) {
          // The model failed; what changed stays on the log for the next build. Our code and the provider's number
          // only, for the build's log line (`../workspaceStore.js`), never a message.
          const codes = Array.isArray(error?.providerCodes) ? error.providerCodes.filter(Number.isSafeInteger) : [];
          const hint = typeof error?.hint === "string" ? [error.hint] : [];
          const reason = typeof error?.code === "string" ? [error.code, ...codes, ...hint].join(":").toLowerCase() : "error";
          const words = typeof error?.providerWords === "string" ? { providerWords: error.providerWords } : {};
          return Response.json({ served: true, failed: true, waiting: null, reason, ...words });
        }
        return Response.json(built === null ? { served: false } : { served: true, ...built });
      }
      case "ws.meaning.snippets":
        // The passage each note found by meaning matched, read beside its text; the gateway asks only for notes its
        // `canSee` already let through.
        if (!store.meaning || rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json({ served: true, snippets: await searchSnippets(store.meaning, fields.asks, fields.chars, store.texAway?.()) });
      case "ws.forwarding.put":
        // The control plane's ledger, whole, at the version it moved to (`forwardingRows.js`), through the door.
        if (!store.forwarding) return Response.json({ kept: false });
        return Response.json(store.forwarding.put(fields));
      case "ws.facts.rows":
        // The control plane's own readers, through the door: unfiltered, as its internal queries are.
        if (!store.facts || store.rows.home() !== HOMES.OBJECT || !OBJECT_FACT_ROW_ASKS.has(fields.ask)) return Response.json({ served: false });
        return Response.json(store.facts.rows(fields));
      case "ws.rows.manifest":
      case "ws.rows.children":
      case "ws.rows.tree":
        if (op === "ws.rows.manifest" && fields.queryStamp === true && store.sdkBudget) {
          return Response.json(await settledAnswer(store, () => store.sdkBudget.query("manifest", fields.surface,
            () => ROW_PAGES[op](rows, fields, judgeFor(rows, fields, store.members ?? null)), fields)));
        }
        if (op === "ws.rows.tree" && rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        if (op === "ws.rows.tree" && fields.folder !== undefined) {
          return Response.json(await settledAnswer(store, () => {
            const judge = judgeFor(rows, fields, store.members ?? null);
            // A member named by the gateway, or a guest (a reader of the pinned workspace), by the guest's own rules.
            const reads = fields.audience === "guest" || (judge.member && fields.userId && !fields.seatRun);
            if (!reads || fields.setupRead) return { served: false, denied: true };
            if (!store.sql || !judge.clearance) return { served: false };
            return listingAnswer(store, { ...fields, path: fields.folder }, judge.clearance);
          }));
        }
        return Response.json(await settledAnswer(store, () => ROW_PAGES[op](rows, fields, judgeFor(rows, fields, store.members ?? null))));
      case "ws.trash.list": // The Trash page's list (members only, as `listTrash` is), or what the emptying erases next (`trashList.js`).
      case "ws.trash.due":
        if (rows.home() !== HOMES.OBJECT || !store.sql || (op === "ws.trash.list" && fields.audience !== "member")) return Response.json({ served: false });
        return Response.json(await settledAnswer(store, () => trashAsk(op, store.sql, () => judgeFor(rows, fields, store.members ?? null))));
      case "ws.mark.open":
        if (!store.marks) throw new WorkspaceRowRefused("this object keeps no marks");
        return Response.json(store.marks.open(fields.token, fields.ttlMs));
      case "ws.mark.close":
        if (!store.marks) throw new WorkspaceRowRefused("this object keeps no marks");
        return Response.json(store.marks.close(fields.tokens));
      case "ws.rows.get":
        return Response.json({ rows: rows.get(fields.ids) });
      case "ws.rows.level": {
        if (rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        const { prefix, after, limit } = fields;
        if (typeof prefix !== "string" || (prefix && !prefix.endsWith("/")) ||
            (after !== null && (typeof after !== "string" || !after.startsWith(prefix))) ||
            !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new WorkspaceRowRefused("invalid folder page");
        return Response.json(await settledAnswer(store, () => {
          const page = rows.level(prefix, after, limit);
          const paths = page.rows.map((row) => row.path).filter((path) => !path.includes("/", prefix.length));
          const changed = paths.length && restampRowVersions(store.sql, rows, Date.now(), { paths });
          return { served: true, ...(changed ? rows.level(prefix, after, limit) : page) };
        }, fields.writing === true));
      }
      case "ws.rows.indexKeys": {
        // Service-only, like ws.rows.files. The projection has no member identity.
        // Return only identities, never bodies or the permission rules themselves.
        const { paths } = fields;
        if (!Array.isArray(paths) || paths.length === 0 || paths.length > MAX_READ_IDS ||
            paths.some(path => typeof path !== "string" || !path || path.length > 1024)) {
          throw new WorkspaceRowRefused("invalid projection paths");
        }
        return Response.json(await settledAnswer(store, () => {
          if (rows.home() !== HOMES.OBJECT || rows.backfilledAt() === null) return { served: false };
          return { served: true, rows: paths.map(path => {
            const row = rows.byPath(path);
            if (!row) return { path, found: false };
            return { path, found: true, kind: row.kind, noteId: row.noteId, etag: row.etag, uploaded: row.uploaded ?? null,
              key: row.storageKey ?? (row.noteId ? `notes/${row.noteId}.md` : null) };
          }) };
        }));
      }
      case "ws.rows.files":
        // The control plane's tree reads, through the door: unjudged rows and the audience's rules from one call,
        // settled like a lookup, so a reader there falls back to its own rows only while this object is behind.
        if (rows.home() !== HOMES.OBJECT) return Response.json({ served: false });
        return Response.json(await settledAnswer(store, () => treeListing(store, fields), fields.writing === true));
      case "ws.rows.listing":
        if (rows.home() !== HOMES.OBJECT || !store.sql) return Response.json({ served: false });
        // This view exposes names and sort metadata only. Version repair belongs to file reads.
        return Response.json(await settledAnswer(store, () => listingAnswer(store, fields)));
      case "ws.rows.list":
        return Response.json(rows.list(fields));
      case "ws.rules.put": {
        const answer = rows.putRules(fields.rules, fields.audience ?? "member");
        if (answer.kept) {
          changed(store, { paths: null, rules: true });
        }
        return Response.json(answer);
      }
      case "ws.rules.get":
        return Response.json({ rules: rows.rules(fields.audience ?? "member") });
      case "ws.state":
        return Response.json({
          home: rows.home(),
          backfilledAt: rows.backfilledAt(),
          encryption: rows.encryption(),
          rows: rows.count(),
          accessVersion: rows.rules()?.accessVersion ?? null,
          ...(store.marks ? { marks: store.marks.count() } : {}),
          ...(store.person ? { access: { home: store.person.home(), person: store.person.person() } } : {}),
          members: membersState(store),
        });
      case "ws.home":
        // A reply lost after a successful switch can be replayed without another mutation.
        if (fields.expectedHome !== undefined && fields.expectedHome !== rows.home()) {
          if (fields.home === rows.home()) return Response.json({ home: rows.home() });
          return Response.json({ error: "home_changed" }, { status: 409 });
        }
        rows.setHome(fields.home);
        store.moveLinks?.refresh();
        return Response.json({ home: rows.home() });
      case "ws.encryption":
        return Response.json({ encryption: rows.setEncryption(fields.state) });
      case "ws.collab.replace":
        // A whole-note save's editing history in one call (`collabReplace.js`); `{served: false}` sends it back.
        return Response.json(await serveCollabReplace(store, fields));
      case "ws.file.memberPut":
        // A member's sheet save, edit grant re-checked synchronously with the conditional put (`memberFilePut.js`).
        return Response.json(await serveMemberFilePut(store, fields));
      case MEMBER_HOLD_OP:
        // A member's bucket-held sheet save: grant and marks re-checked, with a hold over the bucket write.
        return Response.json(await serveMemberFileHold(store, fields));
      case MEMBER_RELEASE_OP:
        return Response.json(serveMemberFileRelease(store, fields));
      case "ws.collab.commit":
        // A live edit from the app's editor, committed here in one call (`collabReplace.js`); `{served: false}` sends it back.
        return Response.json(await serveCollabCommit(store, fields));
      case "ws.collab.read":
        // A note's Markdown and its editing history's text in one call (`collabRead.js`); `{served: false}` sends it back.
        return Response.json(withReadClocks(store, fields, await serveCollabRead(store, fields)));
      case "ws.collab.readMany":
        // Up to fifty of those reads in one call (`collabRead.js`), for `/files/read-many`.
        return Response.json(await serveCollabReadMany(store, fields));
      case "ws.create":
        // A new note's bytes and row in one call (`createNote.js`); `{served: false}` sends it back.
        return Response.json(await serveCreateNote(store, fields));
      case "ws.createLinked":
        // A link's new note, made once however often it is sent (`linkedCreate.js`).
        return Response.json(await serveCreateLinked(store, fields));
      case "ws.backfilled":
        rows.markBackfilled(fields.at);
        store.moveLinks?.refresh();
        return Response.json({ backfilledAt: rows.backfilledAt() });
      default:
        return Response.json({ error: "unknown_op" }, { status: 400 });
    }
  } catch (error) {
    if (error instanceof WorkspaceRowRefused || error instanceof AccessRowRefused || error instanceof WorkspaceMarkRefused || error instanceof FactAskRefused || error instanceof BindingRowRefused || error instanceof SearchAskRefused || error instanceof MeaningAskRefused || error instanceof MailAskRefused || error instanceof OpensRefused) return Response.json({ error: "refused", message: error.message }, { status: 422 });
    throw error;
  }
  } finally {
    releaseHold?.();
  }
}
