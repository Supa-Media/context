/**
 * The Durable Object that holds one workspace's notes, tree rows and access
 * rules (decided by the owner, 2026-11-01;
 * `docs/decisions/storage-and-credentials/workspace-objects.md`). The shape is
 * `workspaceStore/api.js`; the calls are `workspaceStore/serve.js`.
 *
 * Reached only from this gateway, which has already checked who is asking and
 * passes the grant's scope and row tokens; the object decides what those may
 * see with the same `canSee` the gateway runs.
 *
 * It also keeps the app's live file tree (`workspaceStore/treeSockets.js`): a
 * socket the gateway's `/tree` route opened, told again whenever a call here
 * changes a folder it watches.
 *
 * And the app's access screens (`workspaceStore/accessSockets.js`): members,
 * invitations, connected apps and "shared with me", on a socket the gateway's
 * `/presence/access` route opened.
 *
 * And a personal workspace's object is also its person's Tex
 * (`workspaceStore/texHost.js`): Tex's notes, ledger, page and routine alarms,
 * in tables of their own, answered to a call that names the person.
 */

import { bootstrapDocs } from "./workspaceStore/bootstrapDocs.js";
import { runnerBound } from "./botRunner/runnerClient.js";
import { unifiedInbox } from "./botRunner/unified.js";
import { orgCoreOn } from "./projects/orgCore.js";
import { orgRouting } from "./workspaceStore/positionMail.js";
import botRunner from "../../../packages/shared/src/botRunner.cjs";
import { cardOnOurModels } from "./botRunner/onTex.js";
import { texFirst, viaRunner } from "./botRunner/deliver.js";
import { BOT_COMPUTER_OP, botComputers, machineEvent, routeMachineEvent } from "./botRunner/machineRun.js";
import { openFlashCharge, openFlashReceipt } from "./workspaceStore/flashCharge.js";
import { texBatchHere } from "./workspaceStore/texBatch.js";
import { signsOf } from "./workspaceStore/texSigns.js";
import { treeFilesCache } from "./workspaceStore/treeFilesCache.js";
import { workspaceMachines } from "./workspaceStore/machines.js";
import { noteSavers, watchMovedCards } from "./workspaceStore/noteSavers.js";
import { machineSockets } from "./workspaceStore/machineSockets.js";
import { MAC_OBJECT_PATH, macSockets } from "./workspaceStore/macSockets.js";
import { workspaceMarks } from "./workspaceStore/marks.js";
import { workspaceOpens } from "./workspaceStore/opens.js";
import { workspaceHandles } from "./workspaceStore/handleCache.js";
import { pageCopies } from "./workspaceStore/pageCopies.js";
import { ACCESS_HOMES } from "./workspaceStore/access.js";
import { workspaceAccess } from "./workspaceStore/accessRows.js";
import { allOrNone, texObjects } from "./texStore/objects.js";
import { TexObjectRefused } from "./texStore/objects.js";
import { callTexStore } from "./texStore/wire.js";
import { workspaceStub } from "./workspaceStore/api.js";
import { workspaceMembers } from "./workspaceStore/members.js";
import { grantFacts } from "./workspaceStore/grantFacts.js";
import { memberRowGrants } from "./workspaceStore/rowNames.js";
import { workspaceRows } from "./workspaceStore/rows.js";
import { bindingRows } from "./workspaceStore/bindingRows.js";
import { orgChartFacts, orgSaved, seatsFromNotes } from "./workspaceStore/orgChart.js";
import { workspaceForwarding } from "./workspaceStore/forwardingRows.js";
import { workspaceSearch } from "./workspaceStore/searchIndex.js";
import { workspaceMeaning } from "./workspaceStore/meaningIndex.js";
import { bindingEmbedder } from "./search/meaning/embed.js";
import { personRows } from "./workspaceStore/personRows.js";
import { isTokenIndexCall, tokenIndexClient } from "./workspaceStore/tokenIndex.js";
import { isRedMainCall } from "./workspaceStore/redMainIndex.js";
import { phoneAlertWatch } from "./workspaceStore/phoneAlertWatch.js";
import { phoneIndexClient } from "./workspaceStore/phoneIndex.js";
import { phoneAlertsOn, phoneSender } from "./workspaceStore/phoneSend.js";
import { shareIndexClient } from "./workspaceStore/shareIndex.js";
import { workspaceShareTokens } from "./workspaceStore/shareTokens.js";
import { serveWorkspaceStore } from "./workspaceStore/serve.js";
import { flushReach } from "./workspaceStore/serveMembers.js";
import { treeChanges } from "./workspaceStore/treeChanges.js";
import { treeSockets } from "./workspaceStore/treeSockets.js";
import { workspaceMailRows } from "./workspaceStore/mailRows/index.js";
import { aboutRowsChanged, aboutSaved } from "./workspaceStore/aboutSaved.js";
import { botStates } from "./workspaceStore/botStates.js";
import { MAIL_SOCKET_PATH, mailSockets } from "./workspaceStore/mailRows/live.js";
import { accessSockets } from "./workspaceStore/accessSockets.js";
import { watchMembers, watchPerson } from "./workspaceStore/accessWatch.js";
import { keepBotLogins } from "./workspaceStore/botLogins.js";
import { sendBackoff } from "./workspaceStore/sendBackoff.js";
import { createControlPlane } from "./controlPlane/index.js";
import { isTexCall, texHost } from "./workspaceStore/texHost.js";
import { countNoteWrite, countObjectCall, countHeavyStatements, countLookups, countObjectCost, namesLookups, objectCaller } from "./observability/callCounts.js";
import { meteredSql } from "./observability/sqlMeter.js";
import { mirrorOutbox } from "./workspaceStore/mirrorOutbox.js";
import { dropSearchOutbox, searchOutbox, searchOutboxMode } from "./workspaceStore/searchOutbox.js";
import { flushMirror } from "./workspaceStore/mirrorFlush.js";
import { dropGrepIndex, grepBuildSql, grepIndexBuilder, grepIndexMode, indexBuilder } from "./workspaceStore/indexBuild.js";
import { workspaceGrepIndex } from "./workspaceStore/grepIndex.js";
import { dueTimes } from "./workspaceStore/dueTimes.js";
import { erasedBotStores } from "./workspaceStore/botStores.js";
import { botMailWatch } from "./workspaceStore/botMail.js";
import { botWake } from "./workspaceStore/botWake.js";
import { workWakeHere } from "./workspaceStore/workWake.js";
import { MIN_GAP_MS as PERSON_WAKE_GAP_MS, personAskWakeHere } from "./workspaceStore/asks/personWake.js";
import { askLine, botReads, cardIsPrivate, clearForHook, forRunner } from "./workspaceStore/hookClearance.js";
import { personUrgency } from "./workspaceStore/mailUrgency.js";
import { commentTagWatch, moveBotCommentItems } from "./workspaceStore/commentTags.js";
import { mockMakers } from "./workspaceStore/mockMakers.js";
import { docAsksWatch, retireTranscriptLines } from "./workspaceStore/docAsks.js";
import { personNamed } from "./workspaceStore/personNamed.js";
import { texAssists } from "./workspaceStore/principals.js";
import { assigneeRoutesWatch, assigneeRoutingOn } from "./workspaceStore/assigneeRoutes.js";
import { lifecycleAsksWatch } from "./workspaceStore/lifecycleAsks.js";
import { commentPings } from "./workspaceStore/commentPings.js";
import { delegateOf, handleSees, noteOwners, propsOf, userOfHandle } from "./workspaceStore/commentReach.js";
import { commentRoles, commentRolesOn } from "./workspaceStore/commentRoles.js";
import { areaRoutinesWatch } from "./workspaceStore/areaRoutines.js";
import { serverWatchHere } from "./workspaceStore/serverWatch.js";
import { boardWatch } from "./workspaceStore/boardWatch.js";
import { workspaceDecisionLedger } from "./workspaceStore/decisionLedger.js";
import { projectStallWatch } from "./workspaceStore/projectStalls.js";
import { formRowsWatch } from "./workspaceStore/formRows.js";
import { bugRoutes } from "./workspaceStore/bugRoutes.js";
import { setTexInbox, tellHandedBack, texInboxOn, texWake } from "./workspaceStore/texInbox.js";
import { obligationsDue } from "./workspaceStore/obligations.js";
import { unopenedApprovals } from "./workspaceStore/unopenedApprovals.js";
import { projectHandoffOn } from "./workspaceStore/projectHandoff.js";
import { projectLadderHere } from "./workspaceStore/projectLadder.js";
import { projectLimitsHere } from "./workspaceStore/projectLimits.js";
import { shareWorkHere } from "./workspaceStore/shareWork.js";
import { projectFinishedHere } from "./workspaceStore/projectFinished.js";
import { projectHolders } from "./workspaceStore/projectHolders.js";
import { moveLogLinks } from "./workspaceStore/moveLogCalls.js";
import { texSeatWake, texSeatWakeOn } from "./workspaceStore/asks/texSeatWake.js";
import { forgetSeatNote, recordSeatSave, seatLineKey } from "./workspaceStore/asks/seatSavers.js";
import seatMail from "../../../packages/shared/src/mail.cjs";
import { ownerName, texStoreStub, texTimers } from "./texStore/wire.js";
import { TEX_MAIL_ALARM } from "./mail/deliver.js";
import botFolders from "../../../packages/shared/src/botFolders.cjs";

const CALL = "x-tex-call";
/** The least time between two runs of a job whose saves mark it "run now" (`dueTimes.js` `gap`). */
const STALE_GAP_MS = 60_000;
/** The build calls whose answer says whether an index still has changes waiting. */
const INDEX_BUILDS = new Set(["ws.search.build", "ws.meaning.build"]);
/** The calls to a person's Tex that change its notes, which sit in this object's grep index too. */
const TEX_SAVES = new Set(["put", "delete", "wipe"]);

function callOf(request) {
  try {
    return JSON.parse(decodeURIComponent(request.headers.get(CALL) ?? "null"));
  } catch {
    return null;
  }
}

const opOf = (request) => callOf(request)?.op ?? null;

function closeQuietly(ws) {
  try {
    ws.close(1000, "closed");
  } catch {
    // Already closed.
  }
}

export class WorkspaceStore {
  constructor(state, env) {
    this.state = state;
    this.env = env;
    this.store = null;
    this.tree = null;
    this.access = null;
    this.texSide = null;
    // The rows each call reads and writes, counted (`observability/sqlMeter.js`).
    this.meter = null;
  }

  /** What one call cost this object, written as it ends (`countObjectCost`). Never throws. */
  costed(op, caller, started) {
    try {
      const { read, written, heavy, lookups } = this.meter?.take({ all: namesLookups(op) }) ?? { read: 0, written: 0, heavy: [] };
      countObjectCost(this.env, this.state.id?.toString?.(), op, caller, Date.now() - started, read, written);
      if (heavy.length > 0) countHeavyStatements(this.env, this.state.id?.toString?.(), op, heavy);
      if (lookups) countLookups(this.env, this.state.id?.toString?.(), op, lookups);
    } catch {
      // Counting never fails a call.
    }
  }

  /** How this object's person rows are checked (`personRows.js`): strictly, unless a bench object says otherwise. */
  personOptions() {
    return {};
  }

  /** `kind`'s work changed: ask it for its next time again, and re-arm the one alarm (`workspaceStore/dueTimes.js`). */
  armFor(kind) {
    this.ready().due.touch(kind);
    this.tex().arm();
  }

  /** The person's Tex kept here (`workspaceStore/texHost.js`), built on first use. */
  tex() {
    if (this.texSide === null) {
      const store = this.ready();
      // Every other job's next time, from the one list (`workspaceStore/dueTimes.js`): the earliest of them.
      const otherWake = () => store.due.next();
      this.texSide = texHost(this.state, this.env, { otherWake, sql: this.sql(), onTablesReady: () => store.searchOutbox?.ensure() });
    }
    return this.texSide;
  }

  /** This object's SQL, its rows counted for `costed`. */
  sql() {
    this.meter ??= meteredSql(this.state.storage.sql);
    return this.meter.sql;
  }

  ready() {
    if (this.store !== null) return this.store;
    const sql = this.sql();
    // Each note saved here counted as created or edited, by its id (`observability/callCounts.js`), for tex.lc/admin.
    // And a new line in an area's mail, for the bot that holds the area (`workspaceStore/botMail.js`).
    let botMail = null;
    // And a comment that tags a bot, for that bot (`workspaceStore/commentTags.js`).
    let commentTags = null;
    // And a line or comment that asks a bot by a time, for that bot (`workspaceStore/docAsks.js`).
    let docAsks = null;
    // And a project's `assignee:` line naming a person, for that person's assistant (`workspaceStore/assigneeRoutes.js`).
    let assigneeRoutes = null;
    // And an area's routines and its bot's budget, kept here (`workspaceStore/areaRoutines.js`).
    let routines = null;
    // And rows landing in a form's answer sheet, for the owner's Tex (`workspaceStore/formRows.js`).
    let formRows = null;
    // And the workspace board's mentions, and project stall alerts (`workspaceStore/boardWatch.js`, `projectStalls.js`).
    let board = null;
    let stalls = null;
    // And Agent Mail's rows, written from the note as it lands (`workspaceStore/mailRows/`, SUPA-292); null while off.
    let mailRows = null;
    // And when each link was written, so it can be followed through a move (`workspaceStore/moveLogCalls.js`, SUPA-378).
    let moves = null;
    // Who saved each note, for the bots one approval covers (`workspaceStore/noteSavers.js`).
    const savers = noteSavers(sql, Date.now, (key) => objects.head(key)?.etag ?? null);
    const objects = texObjects(sql, {
      project: (key, saved) => store.facts.projectBody(key, saved),
      together: allOrNone(this.state.storage),
      beforePut: (key, bytes, old) => moves?.beforePut(key, bytes, old),
      // The project index reads a changed or deleted key again, marked in this same write (`workspaceStore/projectIndex.js`).
      onDelete: (key) => {
        moves?.removed(key);
        mailRows?.removed(key);
        this.store?.facts?.projectIndexNoted?.(key);
        this.store?.grepBuild?.saved([key]);
        orgSaved(sql);
        try {
          forgetSeatNote(sql, key);
        } catch {
          // Forgetting a deleted note's saver rows never fails the delete.
        }
      },
      onPut: (key, change) => {
        savers.noted(key, change);
        countNoteWrite(this.env, this.state.id?.toString?.(), key, change);
        if (change?.changed === true) this.store?.facts?.projectIndexNoted?.(key);
        if (change?.changed === true) this.store?.grepBuild?.saved([key]);
        // First, so who holds a position is already right for everything told of this save (`workspaceStore/orgTables.js`).
        orgSaved(sql);
        botMail?.noted(key, change);
        commentTags?.noted(key, change);
        docAsks?.noted(key, change);
        assigneeRoutes?.noted(key, change);
        routines?.noted(key, change);
        board?.noted(key, change);
        stalls?.noted(key, change);
        formRows?.noted(key, change);
        mailRows?.noted(key, change);
        if (this.store && this.store.pageCopies.noted(this.store, key, change)) void this.store.mirrorSoon();
        // A save may open or answer an obligation, or land an ask a bot (or a person's assistant, SUPA-254) has not read.
        this.store?.due?.touch("obligations");
        this.store?.due?.touch("botwake");
        this.store?.personWake?.noted();
        try {
          if (typeof key === "string" && key.startsWith("notes/") && change?.changed === true && change.bytes) {
            const text = new TextDecoder().decode(change.bytes);
            const events = seatMail.parseMail(text).events.filter((event) => event.kind === "mail");
            recordSeatSave(sql, key, change, events.map((line) => seatLineKey(text, line)), change.saver);
          }
        } catch {
          // Recording who saved never fails a write.
        }
        this.store?.texSeatWake?.noted(key, change);
        // A project's `about.md`: its lifecycle asks and its holder (`workspaceStore/aboutSaved.js`).
        if (change?.changed === true && this.store) aboutSaved(this.store, key, change);
      },
    });
    const rows = workspaceRows(sql);
    watchMovedCards(sql);
    // What changed in the tree since an open app last asked, in memory only (`workspaceStore/treeChanges.js`).
    rows.treeLog = treeChanges(rows);
    const access = workspaceAccess(sql);
    const facts = grantFacts(sql);
    const log = (event, fields) => console.log(JSON.stringify({ event, ...fields }));
    let decisions;
    const store = {
      grepConcurrencyEnabled: this.env?.CONTEXT_GREP_CONCURRENCY !== "off",
      grepBounded: this.env?.CONTEXT_GREP_BOUNDED !== "off",
      objects,
      rows,
      get decisions() { return decisions ??= workspaceDecisionLedger(sql); },
      // What its notes say about themselves, read from the text held here (`facts.js`); the org chart reads them too.
      facts: orgChartFacts(sql, objects, this.env?.CONTEXT_ORG_CORE, this.env?.CONTEXT_POSITION_ACTOR_LINKS, this.env?.CONTEXT_MOVE_LOG),
      // Where moved notes went, a copy the control plane sends whole behind each change (`workspaceStore/forwardingRows.js`).
      forwarding: workspaceForwarding(sql),
      // The control plane's tree listing, kept until anything here changes (`workspaceStore/treeFilesCache.js`).
      treeFiles: treeFilesCache({ env: this.env }),
      // A word index over that text, so a search is one call here (`workspaceStore/searchIndex.js`).
      search: workspaceSearch(sql, { rows, objects, together: allOrNone(this.state.storage) }),
      // Its own meaning index (`workspaceStore/meaningIndex.js`), built with the model this Worker is bound to.
      meaning: workspaceMeaning(sql, { rows, objects, embed: bindingEmbedder(this.env?.AI), together: allOrNone(this.state.storage) }),
      // How often each note is opened, by people and by AI clients, for search to rank by (`workspaceStore/opens.js`).
      opens: workspaceOpens(sql),
      // "A change is coming" (`workspaceStore/marks.js`): left by a writer before it changes the tree in Convex.
      marks: workspaceMarks(sql),
      // Who each note and folder is open to, and the rules rendered from it (`workspaceStore/accessRows.js`).
      access,
      // The originals of pages turned into notes, closed as their notes are (`workspaceStore/pageCopies.js`).
      pageCopies: pageCopies(sql),
      // Share links with only their token's hash (`workspaceStore/shareTokens.js`).
      shareTokens: workspaceShareTokens(sql),
      // Every old link it keeps is findable from its hash alone (`workspaceStore/shareIndex.js`).
      indexShare: async (hash, workspaceId) => await shareIndexClient(this.env, hash)?.set(workspaceId),
      handles: workspaceHandles(sql),
      // The storage binding, sealed so this object cannot read it (`workspaceStore/bindingRows.js`).
      binding: bindingRows(sql),
      // A personal workspace's object is also its person's: reach, shares to them and their connections.
      person: personRows(sql, this.personOptions()),
      sql,
      // Whose phone an alert address is now (`workspaceStore/phoneIndex.js`).
      phoneIndex: phoneIndexClient(this.env),
      // The positions whose subtree keeps today's route (CONTEXT_ORG_CORE_HOLD), for position reviews (SUPA-236).
      orgHold: () => orgRouting(this.env, rows.runnerWorkspace())?.hold ?? [],
      // Every connection it keeps is findable from an old refresh token (`workspaceStore/tokenIndex.js`).
      indexRefresh: async (hash, personalWorkspaceId) => await tokenIndexClient(this.env, hash)?.set(personalWorkspaceId),
      members: workspaceMembers(sql, { rowGrants: memberRowGrants(sql, access, rows, facts) }),
      grantFacts: facts,
      // A person's own object (`workspace:<personalWorkspaceId>`), told of a member change (`serveMembers.js`).
      reach: (personalWorkspaceId) => {
        const stub = workspaceStub(this.env, personalWorkspaceId);
        if (stub === null) return null;
        return {
          call: async (op, body) => {
            try {
              return await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify(body)))).json();
            } catch (error) {
              // A 422 is a write the person object will never keep: sending it again would be refused again.
              if (error instanceof TexObjectRefused) error.refused = true;
              throw error;
            }
          },
        };
      },
      retryLater: async () => {
        // A failed send waits 30 s, then twice as long each time it fails again, up to 5 minutes (`retry` below).
        const at = retry.failed(Date.now());
        // The one alarm may be set later, for a routine of the person's Tex: the retry comes first.
        const set = await this.state.storage.getAlarm();
        if (set === null || set > at) await this.state.storage.setAlarm(at);
      },
      // Every write so far made durable (`createNote.js` times it, for the save's timings).
      settle: () => this.state.storage.sync(),
      // One storage transaction for `ws.apply`: all of a change lands, or none of it.
      transact: (work) => rows.treeLog.during((inside) => this.state.storage.transactionSync(inside), work),
      // The changes taken for Convex's mirror, written in the transaction that takes them (`workspaceStore/mirrorOutbox.js`).
      mirror: mirrorOutbox(sql),
      // Sends them on, oldest first, one flush at a time (`workspaceStore/mirrorFlush.js`, `controlPlane/rowsMirror.js`).
      flushMirror: () => flushMirror(store, (workspaceId, changes) => createControlPlane(this.env).rowsMirror(workspaceId, changes), log),
      // A flush soon: the alarm runs at once, unless one is already set earlier. The promise says when the alarm is set;
      // a write waits for it before its durable-write wait, so one flush carries both (`serveWrites.js`), never fails.
      mirrorSoon: () =>
        this.state.storage
          .getAlarm()
          .then(async (set) => {
            const at = Date.now();
            if (set === null || set > at) await this.state.storage.setAlarm(at);
          })
          .catch(() => {
            // The change is queued; the next write or alarm arms the flush again.
          }),
    };
    // The search indexes caught up on the alarm while changes wait, not only behind a search.
    store.indexBuild = indexBuilder(store);
    // Grep's own index, kept and served as `CONTEXT_GREP_INDEX` says, on its own clock (`workspaceStore/indexBuild.js`).
    const grepMode = grepIndexMode(this.env);
    store.grepIndex = null;
    store.grepIndexServes = grepMode === "on";
    if (grepMode === "off") {
      try {
        if (dropGrepIndex(sql)) log("grep_index_dropped", {});
      } catch (error) {
        log("grep_index_drop_failed", { reason: String(error?.name ?? "Error") });
      }
    } else {
      const meter = grepBuildSql(sql, this.state.storage.sql);
      const open = () => workspaceGrepIndex(meter.sql, { rows });
      store.grepIndex = open();
      store.grepBuild = grepIndexBuilder(store, { sql, meter, open, owed: () => store.mirror.count() + store.members.pending().length });
    }
    // Ordered SQLite trigger outbox for SearchStore (SUPA-461, `CONTEXT_SEARCH_OUTBOX`, default off).
    const outboxMode = searchOutboxMode(this.env);
    store.searchOutbox = null;
    if (outboxMode === "off") {
      try {
        if (dropSearchOutbox(sql)) log("search_outbox_dropped", {});
      } catch (error) {
        log("search_outbox_drop_failed", { reason: String(error?.name ?? "Error") });
      }
    } else {
      store.searchOutbox = searchOutbox(sql);
      store.searchOutbox.ensure();
    }
    const retry = sendBackoff();
    store.retry = retry;
    // Every job's next time, in one list the alarm is armed from (`workspaceStore/dueTimes.js`). A job's own wake is
    // asked again only when it says its work changed (`armFor`), after it ran, or every few minutes as a safety net.
    store.due = dueTimes(sql, {
      kinds: {
        // Owed copies to Convex's mirror and members' person objects: due now, or at the backed-off retry.
        mirror: { always: true, wake: () => (store.members.pending().length > 0 || store.mirror.count() > 0 ? (retry.at() ?? Date.now()) : null) },
        index: { always: true, wake: () => store.indexBuild.wake() },
        grepindex: { always: true, wake: () => store.grepBuild?.wake() ?? null },
        routines: { gap: STALE_GAP_MS, wake: () => store.areaRoutines?.wake() ?? null },
        botwake: { wake: () => store.botWake?.wake() ?? null },
        // Idle managed bots with work they can move, one looked at each time (`workspaceStore/workWake.js`).
        workwake: { wake: () => store.workWake?.wake() ?? null },
        // Messages waiting to go to a bot on Tex's system together (`workspaceStore/texBatch.js`).
        texbatch: { wake: () => store.texBatch?.wake() ?? null },
        personwake: { gap: PERSON_WAKE_GAP_MS, wake: () => store.personWake?.wake() ?? null },
        texseatwake: { wake: () => store.texSeatWake?.wake() ?? null },
        obligations: { wake: () => store.obligationsDue?.wake() ?? null },
        unopened: { wake: () => store.unopenedApprovals?.wake() ?? null },
        // Projects an offline bot holds, moved up (`workspaceStore/projectLimits.js`).
        projectlimits: { wake: () => store.projectLimits?.wake() ?? null },
        // Projects waiting on an overloaded bot, shown to their manager with who is free (`workspaceStore/shareWork.js`).
        sharework: { wake: () => store.shareWork?.wake() ?? null },
        stalls: { gap: STALE_GAP_MS, wake: () => store.projectStalls?.wake() ?? null },
        forms: { wake: () => store.formRows?.wake() ?? null },
        // Agent Mail's rows filled and repaired from the notes (`workspaceStore/mailRows/writer.js`); never due while off.
        mailrows: { wake: () => store.mailRows?.wake() ?? null },
        // The move log emptied here when no repair has for a week (`workspaceStore/linkSweep.js`).
        movelog: { wake: () => store.moveLinks?.wake() ?? null },
        // Bot logins whose connection has ended, cleared once a day (`workspaceStore/botLogins.js`).
        botlogins: { wake: () => store.botLogins?.wake() ?? null },
        // New messages waiting to alert a person's phone (`workspaceStore/phoneAlertWatch.js`); never due while off.
        phonealerts: { wake: () => store.phoneAlerts?.wake() ?? null },
        // A person's phones whose time is up, deleted (`workspaceStore/personPhones.js`).
        phonesgone: { wake: () => store.person.phones.clearAt() },
        // The stores of bots whose cards were deleted for good, to empty (`workspaceStore/botStores.js`).
        botstores: { wake: () => store.erasedBotStores?.wake() ?? null },
        // Bots waiting for a lent computer, or running on one (`botRunner/machineRun.js`).
        botcomputers: { wake: () => store.botComputers?.wake() ?? null },
        // Work sent to a computer that has not said it took it (`workspaceStore/acceptWait.js`).
        acceptwait: { wake: () => store.machineSockets?.wake() ?? null },
        // Whether the bots' server takes work, looked at every five minutes (`workspaceStore/serverWatch.js`).
        serverwatch: { wake: () => store.serverWatch?.wake() ?? null },
      },
    });
    // A due routine goes to its bot the way mail does: the control plane calls the bot's webhook if one is saved.
    // Resolves the webhook's `{ok, status}` (null when the control plane can't be reached), which the routine keeps.
    // A bot whose card says `runs_on: cloudflare` is handed its mail by the bot runner Worker instead (`botRunner/deliver.js`).
    const runnerCards = (mail) => routines?.bots?.cardOfMail?.(mail) ?? null;
    // A private thread notice stays pending on its own ticket until acknowledged.
    // Never route it through ordinary mail delivery, a webhook or a computer.
    store.notifyThread = async ({ bot, botId, userId, ticket, thread, requestId }) => {
      try {
        const gate = this.env?.TEX_BOT_GATE ?? this.state.exports?.TexBotGate;
        const card = runnerCards(bot);
        if (!gate || !card || !cardOnOurModels(card) || rows.byPath(card.path)?.noteId !== botId) return false;
        const body = JSON.stringify({
          workspaceId: rows.workspaceId(), bot, botId, userId, owner: botFolders.cardOwner(card),
          threadNotice: { ticket, thread, requestId }, message: { type: "thread_notice" },
        });
        const response = await gate.fetch("https://tex-bots/message", {
          method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(60_000),
        });
        return response.ok && (await response.json())?.answer === "taken";
      } catch { return false; }
    };
    const unified = (bot) => unifiedInbox(this.env, rows.runnerWorkspace()) && botRunner.runsOnCloudflare(runnerCards(bot)?.props ?? {});
    store.unifiedInbox = unified;
    // A bot with a card here, run anywhere: a person's urgent line to it ranks first in its work list (SUPA-267).
    store.isBotMail = (mail) => runnerCards(mail) !== null;
    store.bootstrapDocs = (slug) => {
      if (!unifiedInbox(this.env, slug) || slug !== rows.runnerWorkspace() || !runnerBound(this.env)) return;
      if (bootstrapDocs(store)) {
        store.due.touch("routines");
        this.tex().arm();
      }
    };
    // What a webhook call may carry beyond names and paths, only where the bot reads the note (`hookClearance.js`).
    const reads = (bot, path) => botReads(store, bot, path);
    // A bot whose card says `system: tex` is offered to Tex first, and everything else goes on as below (`deliver.js`).
    const orTex = (today) =>
      texFirst(
        {
          // In production the objects run in a Worker of their own, which binds the gateway's gate; anywhere else it is this Worker's.
          gate: this.env?.TEX_BOT_GATE ?? this.state.exports?.TexBotGate,
          workspaceId: () => rows.workspaceId(),
          cardOfMail: runnerCards,
          clear: (message) => clearForHook(message, reads),
          batch: () => store.texBatch,
          box: (message, card) => viaRunner(this.env, rows.workspaceId(), forRunner(message), () => card, rows.runnerWorkspace()),
          sent: (message, answer) => {
            store.botWake?.told();
            this.state.waitUntil?.(answer);
            // One Tex took a message for is looked at for open work, as the box's are.
            this.state.waitUntil?.(answer.then((said) => said?.ok === true && store.texBatch?.onTex(runnerCards(message.bot)) && store.workWake?.noted(message.bot)));
          },
        },
        today,
      );
    const tellBot = orTex((message) => {
      const workspaceId = rows.workspaceId();
      if (workspaceId === null) return null;
      const ran = viaRunner(this.env, workspaceId, forRunner(message), runnerCards, rows.runnerWorkspace(), store.botComputers ?? null);
      if (ran !== null) {
        store.workWake?.noted(message.bot);
        this.state.waitUntil?.(ran);
        return ran;
      }
      const sent = createControlPlane(this.env)
        .botMail(workspaceId, clearForHook(message, reads))
        .then((result) => {
          // A wake for a bot with no webhook (status 0) is nobody to call, not a failure.
          if (result?.ok !== true && !(message.type === "wake" && Number(result?.status ?? 0) === 0)) log("bot_wake_not_taken", { workspaceId, kind: message.type ?? "mail", status: Number(result?.status ?? 0) });
          return result ?? null;
        })
        .catch((error) => {
          log("bot_mail_failed", { workspaceId, kind: message.type ?? "mail", reason: String(error?.reason ?? "unknown") });
          return null;
        });
      this.state.waitUntil?.(sent);
      return sent;
    });
    store.tellTexAgain = tellBot;
    store.texBatch = texBatchHere(store, { tell: tellBot, arm: () => this.armFor("texbatch") });
    routines = areaRoutinesWatch(sql, {
      rows,
      objects,
      facts: store.facts,
      tell: tellBot,
      managed: unified,
      signal: orTex((message) => {
        const sent = viaRunner(this.env, rows.workspaceId(), message, runnerCards, rows.runnerWorkspace(), store.botComputers ?? null);
        if (sent) this.state.waitUntil?.(sent);
        return sent;
      }),
      findAreasRoot: () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null,
      // One delegate seat per person routes their areas' mail (`projects/delegate-seat`): "on", or a list of handles.
      seats: () => this.env?.CONTEXT_DELEGATE_SEAT,
      orgCore: () => orgRouting(this.env, rows.runnerWorkspace()),
      arm: () => this.armFor("routines"),
    });
    store.areaRoutines = routines;
    // Role mail's routing setting, for position mail answered by reference (`positionConversations.js`, SUPA-234).
    store.orgRouting = () => orgRouting(this.env, rows.runnerWorkspace());
    // The delegate seat's guard in this object's save paths (`workspaceStore/seatCheck.js`).
    store.seatSetting = () => this.env?.CONTEXT_DELEGATE_SEAT;
    store.areasRootNow = () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null;
    // An ask still unread after its first call wakes its bot's webhook once more, on the alarm (`workspaceStore/botWake.js`).
    store.botWake = botWake(sql, { inbox: routines.inbox, tell: tellBot, arm: () => this.armFor("botwake"), reads, line: (ask) => askLine({ objects, rows }, ask), urgent: (bot, ask) => personUrgency(sql, bot, ask.note, ask.thread, Date.now()) });
    store.personWake = personAskWakeHere(store, { env: this.env, tell: tellBot, inbox: routines.inbox, arm: () => this.armFor("personwake") });
    // An ask to an executive assistant position Tex holds wakes that person's Tex (SUPA-254, asks/texSeatWake.js).
    store.texSeatWake = texSeatWake(store, {
      ask: (workspaceId, path, owner, since, asks) => createControlPlane(this.env).askTexSeatMail(workspaceId, path, owner, since, asks),
      wake: async (owner, mailboxId) => {
        const stub = texStoreStub(this.env, { person: owner });
        if (stub !== null) await texTimers(stub).schedule({ id: TEX_MAIL_ALARM + mailboxId, at: Date.now(), payload: { owner: ownerName({ person: owner }), mail: mailboxId } });
      },
      workspaceId: () => rows.workspaceId(),
      enabled: () => texSeatWakeOn(this.env),
      arm: () => this.armFor("texseatwake"),
    });
    store.workWake = workWakeHere(store, { env: this.env, managed: unified, cardOf: runnerCards, tell: tellBot, arm: () => this.armFor("workwake") });
    // Role mail an assistant left past its due time, handed back to the person who owes it, on the alarm
    // (`workspaceStore/obligations.js` `handBack`, SUPA-228 Step 0).
    store.obligationsDue = obligationsDue(sql, { handedBack: (handed) => tellHandedBack(store, handed) });
    store.unopenedApprovals = unopenedApprovals(sql, { arm: () => this.armFor("unopened") });
    setTexInbox(sql, () => texInboxOn(this.env, rows.runnerWorkspace()), texWake(this.env, (work) => this.state.waitUntil?.(work)));
    botMail = botMailWatch(sql, {
      unified,
      // SUPA-228 Step 0: role mail to a person-held or vacant position reaches its assistant or manager.
      orgCore: () => orgRouting(this.env, rows.runnerWorkspace()),
      rows,
      objects,
      facts: store.facts,
      routines,
      // Resolves the webhook's `{ok, status, hook?}`, or null when the control plane can't be reached: an ask's state
      // reads it (`askStates.js`), so a non-2xx is retried with backoff instead of counted delivered.
      tell: orTex((message) => {
        const workspaceId = rows.workspaceId();
        if (workspaceId === null) return null;
        store.botWake.told();
        const ran = viaRunner(this.env, workspaceId, forRunner(message), runnerCards, rows.runnerWorkspace(), store.botComputers ?? null);
        if (ran !== null) {
          store.workWake.noted(message.bot);
          this.state.waitUntil?.(ran);
          return ran;
        }
        const sent = createControlPlane(this.env)
          .botMail(workspaceId, clearForHook(message, reads))
          .catch((error) => {
            log("bot_mail_failed", { workspaceId, reason: String(error?.reason ?? "unknown") });
            return null;
          });
        this.state.waitUntil?.(sent);
        return sent;
      }),
    });
    store.botMail = botMail;
    // Bug report routing's ledger and plan, beside the mail watch it writes into (`workspaceStore/bugRoutes.js`).
    store.bugRoutes = bugRoutes(sql, { env: this.env, facts: store.facts, bots: routines.bots, rows, objects, areasRoot: () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null });
    // A playbook's `handler:` may name bots: they are called through their webhooks the way mail calls them.
    formRows = formRowsWatch(sql, { rows, objects, env: this.env, facts: store.facts, bots: () => routines.bots, tell: tellBot, arm: () => this.armFor("forms") });
    store.formRows = formRows;
    // Who each comment is for, one item per person and thread (`workspaceStore/commentPings.js`); the bots' items that
    // waited in their mail queue before comments had their own are moved here once.
    const pings = commentPings(sql);
    store.commentPings = pings;
    moveBotCommentItems(sql, pings);
    // Who made each mock, recorded by the gateway from a save's signer (`workspaceStore/mockMakers.js`).
    store.mockMakers = mockMakers(sql);
    // Who works each position a comment asks, read from the org chart each time (`workspaceStore/commentRoles.js`).
    store.commentRoles = commentRoles(sql, {
      enabled: () => commentRolesOn(this.env, rows.runnerWorkspace()),
      routing: () => orgRouting(this.env, rows.runnerWorkspace()),
      userOf: (handle) => userOfHandle(store, pings, handle),
    });
    commentTags = commentTagWatch(sql, {
      rows,
      objects,
      bots: () => routines.bots,
      pings,
      roles: store.commentRoles,
      makers: store.mockMakers,
      reach: {
        sees: (who, path) => handleSees(store, pings, who, path),
        owner: (path, botOf) => noteOwners(store, propsOf(store.facts, path), botOf),
        delegateOf: (who) => delegateOf(routines.bots, store.facts, () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null, who),
      },
      tell: (message) => void tellBot(message),
      alert: (comment) => store.phoneAlerts?.commented(comment),
    });
    const areasRootNow = () => store.facts.jobs({}, null, () => true)?.jobs?.areas ?? null;
    const sees = (who, path) => handleSees(store, pings, who, path);
    board = boardWatch(sql, { rows, objects, facts: store.facts, bots: () => routines.bots, inbox: () => routines.inbox, sees, areasRoot: areasRootNow, tell: (message) => void tellBot(message) });
    stalls = projectStallWatch(sql, {
      rows,
      objects,
      facts: store.facts,
      bots: () => routines.bots,
      inbox: () => routines.inbox,
      sees,
      tell: (message) => void tellBot(message),
      projectsRoot: () => store.facts.jobs({}, null, () => true)?.jobs?.projects ?? (rows.byPath("projects")?.kind === "folder" ? "projects" : null),
      areasRoot: areasRootNow,
      ladderNow: () => (store.projectHandoff === true ? store.projectLadderNow?.() : null) ?? (() => []),
      seats: () => seatsFromNotes(sql),
      raisedNow: () => store.projectLimits?.raisedNow() ?? (() => null),
      shared: (bot, sees, roomFor, at) => [...(store.projectFinished?.rowsFor(bot, sees) ?? []), ...(store.shareWork?.rowsFor(bot, sees, roomFor, at) ?? [])],
      arm: () => this.armFor("stalls"),
    });
    store.projectStalls = stalls;
    docAsks = docAsksWatch(sql, { rows, objects, inbox: () => routines.inbox, bots: () => routines.bots, orgCore: () => orgCoreOn(this.env, rows.runnerWorkspace()) });
    store.docAsks = docAsks;
    assigneeRoutes = assigneeRoutesWatch(sql, {
      rows,
      objects,
      inbox: () => routines.inbox,
      isBot: (name) => (routines.bots?.cardOfMail?.(name.trim().toLowerCase().replace(/\s+/g, "-")) ?? null) !== null,
      delegateOf: (handle) => (texAssists({ bots: routines.bots, facts: store.facts, areasRoot: areasRootNow }, handle) ? "tex" : delegateOf(routines.bots, store.facts, areasRootNow, handle)),
      personOf: (name) => personNamed({ facts: store.facts, rows, areasRoot: areasRootNow }, name),
      enabled: () => assigneeRoutingOn(this.env),
      orgCore: () => orgCoreOn(this.env, rows.runnerWorkspace()),
    });
    store.assigneeRoutes = assigneeRoutes;
    try {
      retireTranscriptLines(store);
    } catch {
      // Never block workspace startup. The marker rolls back with the change.
      console.log(JSON.stringify({ event: "session_lines_cleanup_failed" }));
    }
    // Lifecycle steps in the inboxes of whoever they wait on (`workspaceStore/lifecycleAsks.js`), read from each sheet
    // the gateway hands over; `CONTEXT_LIFECYCLE_INBOX = "off"` turns it off. `CONTEXT_LIFECYCLE_PINNED = "on"` pins them:
    // no won't-reply close, an unblock note on each, and a blocked step asks only its owner (off by default).
    // `CONTEXT_LIFECYCLE_WAITING_ON = "on"` honours a step's `waiting_on` column: it leaves its owner's check and shows for
    // whoever it waits on (off by default).
    store.lifecycleAsks = lifecycleAsksWatch(sql, {
      rows,
      facts: store.facts,
      inbox: () => routines.inbox,
      bots: () => routines.bots,
      areasRoot: areasRootNow,
      projectsRoot: () => store.facts.jobs({}, null, () => true)?.jobs?.projects ?? null,
      enabled: () => this.env?.CONTEXT_LIFECYCLE_INBOX !== "off",
      pinned: () => this.env?.CONTEXT_LIFECYCLE_PINNED === "on",
      waitingOn: () => this.env?.CONTEXT_LIFECYCLE_WAITING_ON === "on",
      holderOf: (about) => (store.projectHandoff === true ? stalls.heldBy(about) : null),
      // The project's row reads its open steps (`workspaceStore/projectIndex.js`).
      changed: (path) => store.facts.projectStepsNoted?.(path),
      // A step ask to a seat dark over 2 hours is relayed once to its manager; `LIFECYCLE_DARK_RELAY = "off"` is the rollback switch (SUPA-301).
      dark: { seats: () => seatsFromNotes(sql), lastCheck: (bot) => routines.inbox?.lastCheck?.(bot) ?? null, enabled: () => this.env?.LIFECYCLE_DARK_RELAY !== "off" },
    });
    store.projectHandoff = projectHandoffOn(this.env);
    store.projectHolders = projectHolders(sql, {
      facts: store.facts,
      projectsRoot: () => store.facts.jobs({}, null, () => true)?.jobs?.projects ?? null,
      nameOf: (name) => {
        const card = routines.bots?.cardOf?.(name) ?? null;
        return card === null ? null : botFolders.cardMailName(card) ?? null;
      },
    });
    Object.assign(store, projectLadderHere(store));
    store.projectFinished = projectFinishedHere(store);
    store.projectLimits = projectLimitsHere(store, { arm: () => this.armFor("projectlimits") });
    store.shareWork = shareWorkHere(store, { env: this.env, managed: unified, cardOf: runnerCards });
    mailRows = workspaceMailRows(sql, this.env, { objects, rows, transact: store.transact });
    store.mailRows = mailRows;
    // A new message for a person, sent to their phones by their own object (SUPA-376); off without `CONTEXT_PHONE_ALERTS`.
    store.phoneSender = phoneSender(sql, { person: store.person, env: this.env, holder: async (address) => (await store.phoneIndex?.get(address)) ?? null });
    store.armPhones = () => this.armFor("phonesgone");
    store.phoneAlerts = mailRows === null ? null : phoneAlertWatch(sql, { store, enabled: () => phoneAlertsOn(this.env), arm: () => this.armFor("phonealerts") });
    mailRows?.changes.listen((change) => store.phoneAlerts.mailChanged(change));
    store.erasedBotStores = erasedBotStores(sql, this.env, rows);
    // `CONTEXT_MOVE_LOG` is "on", or anything else for off, which forgets the log and leaves links as before it.
    moves = moveLogLinks(sql, { store: () => store, on: this.env?.CONTEXT_MOVE_LOG === "on", arm: () => this.armFor("movelog") });
    store.moveLinks = moves;
    moves.refresh();
    this.store = store;
    const tree = treeSockets(this.state, sql, this.store);
    store.botStates = botStates(store);
    this.mailLive = mailSockets(this.state, sql, this.store);
    mailRows?.changes.listen((change) => this.mailLive.changed(change));
    store.botStates.listen((which) => this.mailLive.botChanged(which));
    this.store.onTreeChange = (change) => {
      // First, so a watcher below that throws cannot leave a change out of it.
      rows.treeLog.noticed(change);
      orgSaved(sql);
      tree.changed(change);
      store.grepBuild?.saved(change?.paths ?? (change?.rules ? [] : null));
      if (change?.rules) store.grepBuild?.rulesChanged();
      mailRows?.treeChanged(change);
      this.mailLive.recheck();
      routines.treeChanged(change);
      // A move may make routines or stalls read their folders again, which they mark without arming: ask both again.
      store.due.touch("routines");
      store.due.touch("stalls");
      store.due.touch("movelog");
      // A new mail note's row lands after its bytes: its first line is told then (`botMail.js`).
      botMail.treeChanged(change);
      this.store?.texSeatWake?.treeChanged(change);
      commentTags.treeChanged(change);
      board.treeChanged(change);
      stalls.treeChanged(change);
      docAsks.treeChanged(change);
      assigneeRoutes.treeChanged(change);
      store.lifecycleAsks.treeChanged(change);
      store.facts?.projectSheetsChanged?.(change);
      // A new project's row lands after its bytes, so its first holder is seen here, not on the save (SUPA-255).
      aboutRowsChanged(store, change);
    };
    this.tree = tree;
    this.access = accessSockets(this.state, sql);
    // The computers this workspace owns: their rows, runs and the runner's socket (`workspaceStore/machines.js`).
    this.store.machines = workspaceMachines(sql, { savers, isMember: (userId) => this.store.members.home() === ACCESS_HOMES.OBJECT && this.store.members.member(userId) !== null });
    // A bot's run is the bots' own and never Tex's; every other event goes to Tex as before (`routeMachineEvent`).
    this.machines = machineSockets(this.state, sql, this.store.machines, {
      notify: (event) => routeMachineEvent(event, { machines: this.store.machines, computers: this.store.botComputers, onTex: this.store.texBatch, tex: (forTex) => machineEvent(this.env, forTex), sign: (run, said) => signsOf(this.store).heard(run, said) }),
      arm: () => this.armFor("acceptwait"), healthOn: () => this.env?.CONTEXT_HEALTH_REPORTING === "on",
    });
    this.store.machineSockets = this.machines;
    this.store.serverWatch = serverWatchHere(this.store);
    this.store.macSockets = this.macs = macSockets(this.state, sql);
    // Load the gate when a computer run starts. It reads the card as the bot’s person.
    const computerGate = () => import("./botRunner/machineRunGate.js");
    this.store.botComputers = botComputers(sql, {
      machines: this.store.machines,
      sockets: this.machines,
      cardOf: runnerCards,
      flashStatus: (card, owner) => owner ? openFlashReceipt(sql, rows.byPath(card.path)?.noteId, owner) : openFlashCharge(sql, rows.byPath(card.path)?.noteId),
      cardPrivate: (card) => cardIsPrivate(this.store, card?.path),
      workspaceId: () => rows.workspaceId(),
      start: async (ask, place, steps) => (await computerGate()).startComputerRun(this.env, ask, place, steps),
      finish: async (done) => (await computerGate()).finishComputerRun(this.env, done),
      endGrant: async (where) => (await computerGate()).endComputerGrant(this.env, where),
      retell: (message) => tellBot(message),
      approved: (card) => this.store.texBatch?.release(card),
      sign: (said) => this.store.botStates.atComputer(said),
      arm: () => this.armFor("botcomputers"),
      later: (work) => this.state.waitUntil?.(work),
    });
    // Convex written behind each take-away access write, before the object reports it done (`controlPlane/accessMirror.js`).
    const mirror = async (workspaceId, change) => await createControlPlane(this.env).accessMirror(workspaceId, change);
    watchMembers(this.store, this.access, this.env, { mirror, judgedAgain: () => tree.notice({ all: true }) });
    watchPerson(this.store, this.access, { mirror, macs: this.macs });
    keepBotLogins(this.store, { later: (work) => this.state.waitUntil?.(work) });
    return this.store;
  }

  async fetch(request) {
    // The object's clock as the call begins: a timed write says how long its trip spent outside the op (`serveWrites.js`).
    const arrived = Date.now();
    // Every call counted by op and caller, under this object's id (`observability/callCounts.js`).
    const tex = isTexCall(request);
    const op = opOf(request) ?? new URL(request.url).pathname.slice(1);
    const caller = objectCaller(request, { tex });
    countObjectCall(this.env, this.state.id?.toString?.(), op, caller);
    try {
      return await this.answer(request, { arrived, tex });
    } finally {
      this.costed(op, caller, arrived);
      this.armGrepBuild();
    }
  }

  /** The alarm set for the grep index where this call asked for it, after its answer has left, so no save waits. */
  armGrepBuild() {
    if (this.store?.grepBuild?.moved() !== true) return;
    const armed = new Promise((resolve) => setTimeout(resolve, 0)).then(() => this.armFor("grepindex")).catch(() => {
      // The alarm that sends this save's mirror copy, or the next grep or save, asks again.
    });
    this.state.waitUntil?.(armed);
  }

  async answer(request, { arrived, tex }) {
    // A call naming its person is their Tex's, sockets included, and nothing of the workspace's.
    if (tex) {
      const call = callOf(request);
      const texSide = this.tex();
      // Ensure Tex table triggers exist before the first Tex write lands.
      this.store?.searchOutbox?.ensure();
      const answer = await texSide.fetch(request);
      if (answer.ok && TEX_SAVES.has(call?.op)) {
        this.store?.grepBuild?.saved(call.op === "wipe" ? null : [call.keys ?? call.key].flat().map((key) => `tex ${key}`));
        this.store?.searchOutbox?.ensure();
        if (call.op === "wipe") this.store?.searchOutbox?.recordWipe();
      }
      return answer;
    }
    // An old refresh token's index object holds two rows and is never a workspace, so none of a workspace's tables are
    // made for it: they were about 255 rows written for each new token (SUPA-399).
    // The red-main mail's object is the same (`redMainIndex.js`).
    if (isTokenIndexCall(opOf(request)) || isRedMainCall(opOf(request))) return await serveWorkspaceStore({ sql: this.sql() }, request);
    const store = this.ready();
    // A computer bot's status, stop and wake, for the app's route (`botRunner/machineRun.js` `serve`).
    if (opOf(request) === BOT_COMPUTER_OP) {
      const fields = await request.json().catch(() => null);
      if (fields === null || fields.workspaceId !== store.rows.workspaceId()) return Response.json({ ok: false, code: "bad_call" });
      return await store.botComputers.serve(fields);
    }
    if ((request.headers.get("Upgrade") || "").toLowerCase() === "websocket") {
      const path = new URL(request.url).pathname;
      if (path === "/machine") return this.machines.accept(request);
      if (path === MAC_OBJECT_PATH) return this.macs.accept(request);
      if (path === MAIL_SOCKET_PATH) return this.mailLive.accept(request);
      return path === "/access" ? this.access.accept(request) : this.tree.accept(request);
    }
    // Whether this is the first call this instance answers: a woken object, for the gateway's log line.
    const cold = this.answered !== true;
    this.answered = true;
    // `alarmsBefore`/`alarmsNow`: whether an alarm began while this call was here (one the call's own write armed).
    const alarmsBefore = this.alarmStarts ?? 0;
    const served = await serveWorkspaceStore(store, request, { arrived, cold, alarm: this.alarmRunning === true, alarmsBefore, alarmsNow: () => this.alarmStarts ?? 0 });
    const response = opOf(request) === "ws.open" && served.ok ? Response.json({ ...(await served.json()), cold }) : served;
    // Where the tree is read from changed: watchers of a workspace switched back are told to read Convex.
    if (opOf(request) === "ws.home" && response.ok) (this.tree.notice({ all: true }), this.mailLive.recheck());
    if (opOf(request) === "ws.write.erase") this.armFor("botstores");
    if (response.ok && opOf(request) === "ws.grep") store.grepBuild?.asked();
    // A build behind a search that left changes waiting: the alarm builds on (`workspaceStore/indexBuild.js`).
    if (INDEX_BUILDS.has(opOf(request)) && response.ok) {
      try {
        const answer = await response.clone().json();
        // Whether a build behind a search did anything: counts and a code, never a path (2026-11-04: @seyi's meaning
        // index never finished its first build, and nothing said why).
        if (opOf(request) === "ws.meaning.build") {
          console.log(JSON.stringify({ event: "meaning_build", reason: answer?.failed === true ? (typeof answer.reason === "string" ? answer.reason : "failed") : answer?.served === true ? (answer.busy === true ? "busy" : "built") : "not_served", ...(Number.isFinite(answer?.waiting) ? { meaningWaiting: answer.waiting } : {}), ...(typeof answer?.providerWords === "string" && /^[a-z ]{1,260}$/.test(answer.providerWords) ? { providerWords: answer.providerWords } : {}) }));
        }
        store.indexBuild.noted(answer);
        if (store.indexBuild.wake() !== null) this.armFor("index");
      } catch {
        // The next search's build call notes it again.
      }
    }
    return response;
  }

  /** Person-object writes still owed by member changes, sent again; then the person's Tex routines that are due. */
  async alarm() {
    // While it runs, a timed write says so (`serveWrites.js`): the alarm shares the object with the calls it overlaps.
    this.alarmRunning = true;
    this.alarmStarts = (this.alarmStarts ?? 0) + 1;
    const started = Date.now();
    try {
      await this.runAlarm();
    } finally {
      this.alarmRunning = false;
      this.costed("alarm", "alarm", started);
    }
  }

  async runAlarm() {
    const store = this.ready();
    // What each step read, as its own cost point (`alarm.<step>`): one alarm read ~900k rows on @supa (2026-12-16).
    let stepStarted = Date.now();
    const step = (name) => {
      this.costed(`alarm.${name}`, "alarm", stepStarted);
      stepStarted = Date.now();
    };
    const due = store.due;
    // Changes owed to Convex's mirror and to members' person objects go first, whenever any are owed. A send that could
    // not finish is tried again later, backing off (`retryLater`); a clean one starts the back-off again.
    if (store.mirror.count() > 0 || store.members.pending().length > 0) {
      const flushed = (await store.flushMirror()).done;
      if (!flushed) await store.retryLater();
      step("mirror");
      const left = await flushReach(store);
      if (flushed && left === 0) store.retry.cleared();
      step("reach");
    }
    const tex = this.tex();
    await tex.alarm();
    step("tex");
    // Each job below runs only when its own time in the list has come (`workspaceStore/dueTimes.js`), then says when
    // it is next due. A job's failure is a code in the log, never a path, and never holds the next job back.
    const runIfDue = async (kind, event, work) => {
      if (!due.isDue(kind)) return;
      try {
        await work();
      } catch (error) {
        console.log(JSON.stringify({ event, reason: String(error?.name ?? "Error") }));
      }
      due.ran(kind);
      step(kind);
    };
    // An area's routines that are due, sent to its bot (`workspaceStore/areaRoutines.js`).
    await runIfDue("routines", "area_routines_failed", () => store.areaRoutines.run());
    // Bots whose asks still wait unread after their first call, woken once more (`workspaceStore/botWake.js`).
    await runIfDue("botwake", "bot_wake_failed", () => store.botWake.run());
    await runIfDue("personwake", "person_ask_wake_failed", () => store.personWake.run());
    await runIfDue("texseatwake", "tex_seat_wake_failed", () => store.texSeatWake.run());
    await runIfDue("texbatch", "tex_batch_failed", () => store.texBatch.run());
    await runIfDue("workwake", "work_wake_failed", () => store.workWake.run());
    // Obligations an assistant left overdue, handed back to their person (`workspaceStore/obligations.js`).
    await runIfDue("obligations", "obligations_hand_back_failed", () => store.obligationsDue.run());
    // Approvals a person has not opened, told to their Tex (`workspaceStore/unopenedApprovals.js`).
    await runIfDue("unopened", "unopened_approvals_failed", () => store.unopenedApprovals.run());
    await runIfDue("projectlimits", "project_limits_failed", () => store.projectLimits.run());
    await runIfDue("sharework", "share_work_failed", () => store.shareWork.run());
    // Project stall alerts that are due (`workspaceStore/projectStalls.js`).
    await runIfDue("stalls", "project_stalls_failed", () => store.projectStalls.run());
    // A form's rows that are due, sent to the owner's Tex (`workspaceStore/formRows.js`).
    await runIfDue("forms", "form_rows_failed", () => store.formRows.runDue());
    await runIfDue("mailrows", "mail_rows_failed", () => store.mailRows?.run());
    await runIfDue("movelog", "move_log_failed", () => store.transact(() => store.moveLinks.run()));
    await runIfDue("botlogins", "bot_logins_failed", () => store.botLogins.clear());
    await runIfDue("phonealerts", "phone_alerts_failed", () => store.phoneAlerts?.run());
    await runIfDue("phonesgone", "phones_gone_failed", () => store.person.phones.clear());
    await runIfDue("botstores", "bot_stores_failed", () => store.erasedBotStores.run());
    // First, so what a computer never took waits again before what waits is tried.
    await runIfDue("acceptwait", "accept_wait_failed", () => store.machineSockets.giveUp());
    await runIfDue("serverwatch", "server_watch_failed", () => store.serverWatch.run());
    // Bots waiting for a lent computer are tried again, and a run whose result never came is settled.
    await runIfDue("botcomputers", "bot_computers_failed", () => store.botComputers.run());
    // The search indexes, after Tex's routines, so a build never holds a routine back. Grep's first: it waits on no
    // model. Its rows are its own point (`grepBuildSql`); what its pauses let in is counted with the steps after it.
    if (store.grepBuild !== undefined && due.isDue("grepindex")) {
      const { read, written } = await store.grepBuild.run();
      due.ran("grepindex");
      countObjectCost(this.env, this.state.id?.toString?.(), "alarm.grepindex", "alarm", Date.now() - stepStarted, read, written);
      stepStarted = Date.now();
    }
    await runIfDue("index", "index_build_failed", () => store.indexBuild.run());
    tex.arm();
    step("arm");
  }


  async webSocketMessage(ws, raw) {
    const started = Date.now();
    try {
      return await this.frame(ws, raw);
    } finally {
      this.costed("frame", "socket", started);
    }
  }

  async frame(ws, raw) {
    this.ready();
    const id = this.state.id?.toString?.();
    if (this.tex().owns(ws)) return (countObjectCall(this.env, id, "frame.tex", "socket"), this.tex().message(ws, raw));
    if (this.access.owns(ws)) return (countObjectCall(this.env, id, "frame.access", "socket"), await this.access.message(ws, raw));
    if (this.machines.owns(ws)) return (countObjectCall(this.env, id, "frame.machine", "socket"), await this.machines.message(ws, raw));
    if (this.macs.owns(ws)) return (countObjectCall(this.env, id, "frame.mac", "socket"), this.macs.message(ws, raw));
    if (this.mailLive.owns(ws)) return (countObjectCall(this.env, id, "frame.mail", "socket"), await this.mailLive.message(ws, raw));
    countObjectCall(this.env, id, "frame.tree", "socket");
    await this.tree.message(ws, raw);
  }

  async webSocketClose(ws) {
    this.ready();
    if (this.tex().owns(ws)) return closeQuietly(ws);
    if (this.access.owns(ws)) return this.access.closed(ws);
    if (this.machines.owns(ws)) return await this.machines.closed(ws);
    if (this.macs.owns(ws)) return this.macs.closed(ws);
    if (this.mailLive.owns(ws)) return this.mailLive.closed(ws);
    this.tree.closed(ws);
  }

  async webSocketError(ws) {
    this.ready();
    if (this.tex().owns(ws)) return closeQuietly(ws);
    if (this.access.owns(ws)) return this.access.closed(ws);
    if (this.machines.owns(ws)) return await this.machines.closed(ws);
    if (this.macs.owns(ws)) return this.macs.closed(ws);
    if (this.mailLive.owns(ws)) return this.mailLive.closed(ws);
    this.tree.closed(ws);
  }
}
