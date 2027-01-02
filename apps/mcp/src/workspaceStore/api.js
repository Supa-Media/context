/**
 * The workspace object's contract: one Durable Object per workspace that
 * holds its notes' text, its tree rows and its access rules, and answers a
 * read with the permission check and the text in one call (decided by the
 * owner, 2026-11-01; `docs/decisions/storage-and-credentials/workspace-objects.md`).
 *
 * This file is the one place the shape is written down. The object's side is
 * `workspaceStore/serve.js`; the gateway's client is `workspaceClient` below;
 * the store routing that sends note bodies there is `store/workspaceRouting.js`.
 *
 * What lives in the object:
 * - **Bodies**: `notes/<noteId>.md` and everything under `.context/collaboration/`,
 *   R2-shaped (keys, etags, conditional writes, chunked values), the same
 *   storage as Tex's objects (`texStore/objects.js`). Files (`files/…`) do not.
 * - **Rows**: one per tree row: `{id, noteId, path, kind, storageKey, etag, size, collaborates, uploaded, role, order, archiveOf, at}`.
 *   `at` is the writer's clock; a row older than the one held is ignored, so
 *   replays and out-of-order pushes cannot roll a row back.
 * - **Rules**: the workspace's access rules exactly as the control plane renders
 *   them for the gateway today (`store/privacyAuthority.js` `HeldRules`), one
 *   copy per audience (`member`, `guest`: a guest never sees a `team` row), with
 *   `accessVersion`; an older version is ignored. A Tex guest chat's rules are
 *   not kept: those reads stay on the control plane's path.
 * - **Paths**: each row's full path. A folder whose path changes (a move is one
 *   row) rewrites every row under it in the same call.
 * - **State**: `home` (where bodies are read from: `bucket` | `dual` | `object`),
 *   `backfilledAt`, counts.
 *
 * Nothing in the object decides who the caller is: the gateway has already
 * resolved the grant and passes its `scope` (`private` | `team`) and the row
 * tokens it holds (`groups`). The object runs `canSee` from
 * `privacy/engine.js`, unchanged, over its own rows and rules.
 *
 * A refused note and a missing note get the same answer (`{id, found: false}`)
 * after the same work, so a read cannot tell them apart (non-negotiable #5).
 */

import { ALERT_PICTURE_OP } from "./alertPictures.js";
import { BOT_STATE_OP } from "./botStates.js";
import { DECISION_OPS } from "./decisionLedger.js";
import { R2Store } from "../store/r2.js";
import { objectByName } from "../objectPlace.js";
import { callTexStore, texBucket } from "../texStore/wire.js";
import { personAccessClient } from "./personClient.js";
import { restartSafeStub } from "./restartRetry.js";
import { TEX_GIVEN_OP } from "./texGiven.js";
import { TEX_HELPER_OP } from "./texHelpers.js";
import { TEX_LIMIT_OP } from "./texLimits.js";

/** Where a workspace's note bodies are read from. */
export const HOMES = Object.freeze({ BUCKET: "bucket", DUAL: "dual", OBJECT: "object" });
const HOME_VALUES = new Set(Object.values(HOMES));
export const isHome = (value) => HOME_VALUES.has(value);

/** The most notes one `read` call answers. */
export const MAX_READ_IDS = 500;
/** The most rows one `rows.put` call carries. */
export const MAX_ROWS_PER_PUT = 2000;

const NOTE_KEY = /^notes\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.md$/;
const COLLABORATION = ".context/collaboration/";

/**
 * Saved versions of a shared document (`packages/collaboration/src/storage.js` `REVISION_PREFIX`). Never deleted, so
 * they are most of a busy workspace's bytes (@supa: 13.1 GB of 13.3). The object keeps only each document's current
 * and pending ones, which a read needs; older ones are read from the bucket, only as an offline merge's base.
 */
export const REVISIONS = ".context/collaboration/v1/revisions/";
const DOCUMENT_STATE = /^\.context\/collaboration\/v1\/documents\/([A-Za-z0-9_-]+)\.json$/;
export const isRevisionKey = (key) => typeof key === "string" && key.startsWith(REVISIONS);
/** The document id a document-state key names (`documents/<id>.json`, never its `operations/`), else null. */
export const documentStateId = (key) => (typeof key === "string" ? DOCUMENT_STATE.exec(key)?.[1] ?? null : null);

/** A key whose bytes live in the workspace object: a note's text or its shared-editing history. */
export function isWorkspaceObjectKey(key) {
  return typeof key === "string" && (NOTE_KEY.test(key) || (key.startsWith(COLLABORATION) && !key.includes("..") && !key.includes("\0")));
}

/** The one object name per workspace. Exported so a test can pin that two workspaces never share one. */
export function workspaceObjectName(workspaceId) {
  if (typeof workspaceId !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(workspaceId)) throw new TypeError("a workspace object belongs to one workspace");
  return `workspace:${workspaceId}`;
}

/** The workspace's object stub, `null` without the binding. Placed in eastern North America, beside most of its readers. */
export function workspaceStub(env, workspaceId) {
  const namespace = env?.WORKSPACE_STORE;
  if (!namespace || typeof namespace.idFromName !== "function") return null;
  return objectByName(namespace, workspaceObjectName(workspaceId));
}

/**
 * The gateway's client for one workspace's object. `null` without the binding.
 *
 * - `bodies`: a ContextStore (`store/r2.js`) over the object's keys.
 * - `userId` (optional on every read): who is reading, judged by the object's own members where it decides access
 * - `rows.lookup({paths, scope, groups, audience, withBody?, workspaceKind?})`, `rows.resolve({noteIds, ...})` → `{rows: [{found, path, noteId, key, etag, kind, collaborates, body?}], accessVersion}`;
 *   `withBody` on a one-path lookup carries the found note's Markdown as `body: {meta, text}` (`lookupBody.js`);
 *   `withSheets` adds each found row's `size`
 * - `read({ids, scope, groups, audience})` → `{notes: Array<{id, found: true, path, etag, contentType, text}|{id, found: false}>, accessVersion}`
 * - `visible({ids, scope, groups})` → booleans, the same check (for the parity checker)
 * - `rows.manifest({folder, cursor, scope, groups, audience})` → `{served: true, entries: [{path, etag, size, updatedAt, noteId}], cursor}`
 *   or `{served: false}`: the agent tools' listing, judged the same way (`workspaceStore/manifest.js`)
 * - `rows.tree({cursor, scope, groups, audience})` → `{served: true, entries, folders, cursor, truncated, manifestUsable}`
 *   or `{served: false}`: the app's whole-tree walk, `syncManifest`'s shape (`manifest.js` `treePage`). With `mark: true`
 *   the first page may carry a `marker`; with `since: marker` the answer is only what changed, `{served: true, changes:
 *   true, entries, gone, folders, goneFolders, marker}`, or `{served: true, full: reason}` for "take the whole list".
 *   Tex's setup read is given neither: its rules are made for each call
 * - `rows.put(rows)`, `rows.remove(ids, at)`, `rows.get(ids)`, `rows.list({after, limit})`
 * - `rows.snapshot({epoch, rows, last, mode})`: a whole copy in pages; `replace` swaps on the last page, `merge` upserts
 * - `rows.names({paths, canWrite})` → `{served, files, folders, behind?}`: a writer's "is that name taken?", unfiltered,
 *   only for a call the gateway attests is a writer's (`workspaceStore/namesTaken.js`); `{count: true, canWrite}` →
 *   `{served, notes}`, how many notes there are
 * - `rows.digest()` → `{rows, sha256}` over the live rows in id order (fields: id, noteId, path, kind, storageKey, etag, size, collaborates, uploaded, role, order, archiveOf)
 * Every `ws.*` call names its workspace; the object pins the first it sees and refuses any other.
 * - `facts({ask, ..., scope, groups, audience})`: a note facts ask (`props`, `links`, `neighbors`) answered from the
 *   text held here (`workspaceStore/facts.js`), in the control plane's `/gateway/tree/facts` shape; `{served: false}`
 *   before the notes live here
 * - `forwardingPut({version, entries})` → `{kept, version}`: the control plane's forwarding ledger, whole, kept when
 *   its version is at least the one held (`workspaceStore/forwardingRows.js`); `facts({ask: "forwarding"})` answers it
 * - `orientSurvey({scope, groups, audience})` → `{served: true, survey}` or `{served: false}`: `orient`'s map of the
 *   workspace for that reader, drawn in the object (`workspaceStore/orientSurvey.js`)
 * - `factRows({ask: "props"|"links"|"chaos"|"candidates"|"linking"|"jobs", paths?})`: the same facts unfiltered, for the control plane's own readers
 *   through the door, which judge every path themselves
 * - `rows.files({after, limit, root, audience})` → `{served, rows, cursor, rules, behind?}`: live file rows in path order and
 *   the audience's held rules, for the control plane's tree reads (`lib/nodes/objectTreeStore.ts`); `{served: false}` before home `object`
 * - `rows.listing({path, scope, groups, audience})` → `{served, listing, behind?}`: one folder at a clearance the control plane resolved
 * - `grants.view({userId, emails, blocked?, noteId|path, list?})` → `{served: false}` | `{served: true, view: null | {path, kind,
 *   noteId, names, mayEdit, entries?, more?}}`: an outsider's grant judged here from this object's own grant rows and
 *   guest rules (`grantView.js`), for the granted read through Convex (`lib/grants/fromObject.ts`)
 * - `rules.put(heldRules, audience)`, `rules.get(audience)`
 * - `apply({rows, removed, at, rules: {member?, guest?}})`: rows, removals and rules in one storage transaction
 * - `state()` → `{home, backfilledAt, encryption, rows, objects, accessVersion, members: {home, members, invites, reachPending}}`; `setHome(home)`; `setEncryption("none"|"keyed")`; `markBackfilled(at)`
 * - `members.*`, `invites.*`: who belongs to the workspace (`workspaceStore/members.js`): see `membershipClient`.
 * - `collab.replace({path, key, noteId, legacyEtag?, rowEtag?, expectedEtag, text})` → `{served: true, result|error, markdown, writes, deletes}`
 *   or `{served: false, writes?, deletes?}`: a whole-note save's editing history run in the object (`collabReplace.js`);
 *   `onlyCurrent: false` keeps the exact-base merge the app's replacement asks for
 * - `collab.commit({path, key, noteId, documentId, update, record?})` → the same answer: a live edit committed there
 * - `mail.since({path, name, readThrough, scope, groups, audience})` → `{served, found, path, fresh}` and
 *   `mail.wait({path, from, to, since, timeoutMs, scope, groups, audience})` → `{served, found, answers}`: a note's mail,
 *   read in the object (`workspaceStore/mailOps.js`)
 * - `collab.read({path, key, noteId, start?})` → `{served: true, markdown, collaboration|error, writes, deletes}` or
 *   `{served: false}`: a note's Markdown and its editing history's text, for a read (`collabRead.js`); `start: true`
 *   starts the history of a note nothing has edited together yet; `collab.readMany({paths, start?, budget?})` →
 *   `{served: true, answers: [{path, ...}]}`: up to fifty of those reads by path in one call
 * - `open(userId)` → `{home, backfilledAt, encryption, accessHome, member, rules, binding: {sealed, at}|null, epoch}`:
 *   what a request's store is built from, in one call; `open(userId, {setupRead: true})`, Tex's setup read: the member
 *   rules narrowed to the setup's folders (`setupRules.js`) and the binding, `setupRead: true` when it could answer;
 *   `open(userId, {room: [userIds]})`, a group chat's: also `room`, who each of its people is here and what the rows
 *   give them (`bindingRows.js` `peopleAnswer`);
 *   `binding.put({sealed, at, epoch})` → `{kept, epoch}`,
 *   `binding.clear()` → `{epoch}` (`workspaceStore/bindingRows.js`)
 */
export function workspaceClient(env, workspaceId, slug = null) {
  // A read, or a write carrying an etag, caught by a deploy's restart is asked once more on a fresh stub (`restartRetry.js`).
  const stub = restartSafeStub(() => workspaceStub(env, workspaceId), env);
  if (stub === null) return null;
  const ask = async (op, fields = {}) => await (await callTexStore(stub, op, {}, new TextEncoder().encode(JSON.stringify({ ...fields, workspaceId, ...(op === "ws.open" && slug ? { runnerWorkspace: slug } : {}) })))).json();
  let originalsDue = false;
  /** A write op. One the object left to the control plane, or that left an original open, is noted. */
  const written = async (op, fields) => {
    const answer = await ask(op, fields);
    if (answer?.ok === false || answer?.originals > 0) originalsDue = true;
    return answer;
  };
  return {
    bodies: new R2Store(texBucket(stub)),
    // A whole decision transition, including delivery intent, replaces exactly one version.
    positionInbox: fields => ask(DECISION_OPS.INBOX, fields),
    // Check the recipient's current access before serving the alert picture.
    alertPicture: ({ userId, card, image }) => ask(ALERT_PICTURE_OP, { userId, card, image }),
    // How a bot is doing, from its runner (`botStates.js`).
    botState: fields => ask(BOT_STATE_OP, fields),
    // Which run of a Tex bot started which helper (`texHelpers.js`).
    texThreads: fields => ask("ws.tex.threads", fields),
    texHelper: fields => ask(TEX_HELPER_OP, fields),
    // What was handed to Tex on which run's grant, and what became of a run Tex lost (`texGiven.js`).
    texGiven: fields => ask(TEX_GIVEN_OP, fields),
    // A Tex bot's day against its card's limit: asked, raised, and told once (`texLimits.js`).
    texLimit: fields => ask(TEX_LIMIT_OP, fields),
    // The unified inbox (`owedList.js`): `{actors}` lists, `{actors, claim}` marks one as being worked on.
    owed: fields => ask(DECISION_OPS.OWED, fields),
    // Position reviews (SUPA-236, `positionReviews.js`): `{call, actors, ...}`, the actors the gateway resolved.
    positionReview: fields => ask(DECISION_OPS.REVIEW, fields),
    createDecision: ({ decisionId, record, expectedChartVersion }) => ask(DECISION_OPS.CREATE, { decisionId, record, expectedChartVersion }),
    hasDecisionReview: ({ actors, grantId, now }) => ask(DECISION_OPS.HAS_REVIEW, { actors, grantId, now }),
    decisionReviewCandidates: ({ actors, grantId, now }) => ask(DECISION_OPS.REVIEW_CANDIDATES, { actors, grantId, now }),
    pendingDecisions: ({ limit } = {}) => ask(DECISION_OPS.PENDING, { limit }),
    readDecision: ({ decisionId }) => ask(DECISION_OPS.READ, { decisionId }),
    replaceDecision: ({ decisionId, expectedVersion, record, expectedChartVersion }) => ask(DECISION_OPS.REPLACE, { decisionId, expectedVersion, record, expectedChartVersion }),
    read: async ({ ids, scope, groups = [], audience = "member", userId = null, seatRun = false, chatNames = null }) => await ask("ws.read", { ids, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}) }),
    visible: async ({ ids, scope, groups = [], audience = "member", userId = null, seatRun = false }) => (await ask("ws.visible", { ids, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) })).visible,
    rows: {
      put: async (rows, rulesVersion) => await ask("ws.rows.put", { rows, ...(Number.isFinite(rulesVersion) ? { rulesVersion } : {}) }),
      remove: async (ids, at, rulesVersion) => await ask("ws.rows.remove", { ids, at, ...(Number.isFinite(rulesVersion) ? { rulesVersion } : {}) }),
      get: async (ids) => await ask("ws.rows.get", { ids }),
      lookup: async ({ paths, scope, groups = [], audience = "member", userId = null, seatRun = false, chatNames = null, withBody = false, withSheets = false, metrics = false, workspaceKind = null, chatHome = null, setupRead = false }) => await ask("ws.rows.lookup", { paths, scope, groups, audience, ...(setupRead === true ? { setupRead: true } : {}), ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}), ...(withBody === true ? { withBody: true } : {}), ...(withSheets === true ? { withSheets: true } : {}), ...(metrics === true ? { metrics: true } : {}), ...(workspaceKind === "personal" || workspaceKind === "shared" ? { workspaceKind } : {}), ...(chatHome && typeof chatHome === "object" ? { chatHome: { folder: chatHome.folder, chat: chatHome.chat } } : {}) }),
      resolve: async ({ noteIds, scope, groups = [], audience = "member", userId = null, seatRun = false, asPerson = false, chatNames = null }) => await ask("ws.rows.resolve", { noteIds, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(asPerson === true ? { asPerson: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}) }),
      // Each path's row whoever may see it: for a writer that must find the note (`store/objectIdHooks.js`).
      indexKeys: async ({ paths }) => await ask("ws.rows.indexKeys", { paths }),
      list: async ({ after = null, limit = 1000 } = {}) => await ask("ws.rows.list", { after, limit }),
      listing: async (/** @type {{path: string, scope: string, groups?: string[], audience?: string}} */ options) =>
        await ask("ws.rows.listing", { path: options.path, scope: options.scope, groups: options.groups ?? [], audience: options.audience ?? "member" }),
      level: async (/** @type {{prefix: string, after?: string | null, limit?: number, writing?: boolean}} */ options) =>
        await ask("ws.rows.level", { prefix: options.prefix, after: options.after ?? null, limit: options.limit ?? 1000, ...(options.writing ? { writing: true } : {}) }),
      files: async (/** @type {{after?: string | null, limit?: number, root?: string | null, audience?: string, rulesOnly?: boolean, compact?: boolean, writing?: boolean}} */ options = {}) =>
        await ask("ws.rows.files", { after: options.after ?? null, limit: options.limit ?? 1000, root: options.root ?? null, audience: options.audience ?? "member", ...(options.rulesOnly ? { rulesOnly: true } : {}), ...(options.compact ? { compact: true } : {}), ...(options.writing ? { writing: true } : {}) }),
      manifest: async ({ folder = "", queryStamp = false, surface, app, cursor = null, depth = null, only = null, scope, groups = [], audience = "member", userId = null, seatRun = false, chatNames = null }) =>
        await ask("ws.rows.manifest", { folder, ...(queryStamp ? { queryStamp, surface, app } : {}), ...(cursor ? { cursor } : {}), ...(Number.isInteger(depth) ? { depth } : {}), ...(typeof only === "string" ? { only } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}) }),
      tree: async ({ folder = null, cursor = null, since = null, mark = false, setupRead = false, scope, groups = [], audience = "member", userId = null, seatRun = false, chatNames = null }) =>
        await ask("ws.rows.tree", { ...(typeof folder === "string" ? { folder } : {}), ...(cursor ? { cursor } : {}), ...(since && !setupRead ? { since } : {}), ...(mark === true && !setupRead ? { mark: true } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}) }),
      children: async ({ folders, scope, groups = [], audience = "member", userId = null, seatRun = false, chatNames = null }) =>
        await ask("ws.rows.children", { folders, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(Array.isArray(chatNames) ? { chatNames } : {}) }),
      snapshot: async ({ epoch, rows, last = false, mode = "replace", expectedHome = /** @type {string | undefined} */ (undefined), rulesVersion = /** @type {number | undefined} */ (undefined) }) => await ask("ws.rows.snapshot", { epoch, rows, last, mode, expectedHome, ...(Number.isFinite(rulesVersion) ? { rulesVersion } : {}) }),
      digest: async () => await ask("ws.rows.digest"),
      names: async ({ paths = /** @type {string[] | undefined} */ (undefined), count = false, canWrite, writing = false }) => await ask("ws.rows.names", { ...(count === true ? { count: true } : { paths }), canWrite: canWrite === true, ...(writing === true ? { writing: true } : {}) }),
    },
    // The Trash page's list (`trashList.js`): each trashed thing this reader may see, judged as a listing is.
    trash: {
      list: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.trash.list", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
      // Where the note once at `path` went (`trashedPlace`).
      place: async (/** @type {{path: string, scope: string, groups?: string[], audience?: string, userId?: string | null}} */ { path, scope, groups = [], audience = "member", userId = null }) => await ask("ws.trash.list", { path, scope, groups, audience, ...(userId ? { userId } : {}) }),
      // The stamp folder the daily emptying erases next (`dueStampFolder`), for the control plane once its copy has stopped.
      due: async () => await ask("ws.trash.due", {}),
    },
    // The bots that keep a store of their own (`botStores.js`): one bot's id by its mail name, and the stores a reader may copy.
    botStores: {
      open: async ({ bot, handles, ...reader }) => await ask("ws.botstore.open", { bot, handles, ...reader }),
      list: async ({ handles, ...reader }) => await ask("ws.botstore.list", { handles, ...reader }),
    },
    // The private folder one bot run may read, recorded as it starts (`runFolders.js`).
    runFolder: {
      keep: async ({ run, folder, until }) => await ask("ws.runfolder.keep", { run, folder, until }),
      of: async ({ run }) => await ask("ws.runfolder.of", { run }),
      recent: async ({ bot }) => await ask("ws.runfolder.recent", { bot }),
    },
    // What a bot that runs on Tex spent today, against its card's limit (`botSpend.js`).
    botSpend: {
      flash: async (fields) => await ask("ws.botspend.flash", fields),
      check: async ({ bot, handles, ...reader }) => await ask("ws.botspend.check", { bot, handles, ...reader }),
      add: async ({ bot, handles, microUsd, key, use, ...reader }) => await ask("ws.botspend.add", { bot, handles, microUsd, ...(key === undefined ? {} : { key }), ...(use === undefined ? {} : { use }), ...reader }),
    },
    // Bug report routing (`data/sync/bugRouting.js`, `workspaceStore/bugRoutes.js`): the reports' plan, and the lines the gateway could not write.
    bugs: {
      route: async (body) => await ask("ws.bugs.route", body),
      failed: async (body) => await ask("ws.bugs.failed", body),
      holder: async (body) => await ask("ws.bugs.holder", body),
    },
    // The red-main mail (`redMain/door.js`): each position's bot's mailbox, null for a person's or an empty one.
    redMain: { boxes: async ({ positions }) => await ask("ws.redmain.boxes", { positions }) },
    // Lifecycle steps in the bots' inboxes (`lifecycleAsks.js`): the sheets whose saves the object has not read, and
    // one handed over (`apps/unreadSheets.js`), and the names with no inbox, each at a reader's clearance.
    lifecycle: {
      stale: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.lifecycle.stale", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
      saved: async ({ path, text, etag = null, sealed = false, scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.lifecycle.saved", { path, text, ...(typeof etag === "string" ? { etag } : {}), ...(sealed === true ? { sealed: true } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
      unknown: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.lifecycle.unknown", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
      unreached: async ({ names = [] } = {}) => await ask("ws.lifecycle.unreached", { names }),
    },
    // A sheet's save handed over for form wakes, and a Tex session's mark on one (`formRows.js`, `forms/wakeFeed.js`).
    form: {
      /** The same sheet saved locked: its rows are forgotten, and none of its text is sent. */
      locked: async ({ path, etag = null }) => await ask("ws.sheet.locked", { path, etag }),
      /** The files apps declared with rows left out (`sheetIndex.js` `flagged`), at a reader's clearance. */
      flagged: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.sheet.flagged", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
      saved: async ({ path, etag = null, text, own = false, workspaceKind = null }) => await ask("ws.form.saved", { path, etag, text, own: own === true, ...(workspaceKind ? { workspaceKind } : {}) }),
      own: async ({ path, etag }) => await ask("ws.form.own", { path, etag }),
    },
    facts: async (request) => await ask("ws.facts", request),
    orientSurvey: async (request) => await ask("ws.orient.survey", request),
    // `search` with `grep` over this object's own notes, for one reader (`workspaceStore/grepHere.js`).
    grep: async (request) => await ask("ws.grep", request),
    factRows: async (request) => await ask("ws.facts.rows", request),
    // The control plane's share reads (`serveShares.js`), unfiltered like `factRows`: each caller judges what it shows.
    shares: {
      entry: async ({ noteId, kind }) => await ask("ws.share.entry", { noteId, kind }),
      list: async ({ path }) => await ask("ws.share.list", { path }),
      settings: async () => await ask("ws.share.settings"),
      opening: async ({ action, items, owner }) => await ask("ws.share.opening", { action, items, owner }),
    },
    // Share links (`shareLinks.js`, `shareLinkOpens.js`): `by` is the signed-in person, whom the object checks is an owner.
    shareLinks: {
      list: async ({ by }) => await ask("ws.sharelinks.list", { by }),
      change: async ({ by, kind, ...change }) => await ask("ws.sharelinks.change", { ...change, by, kind }),
      open: async (request) => await ask("ws.sharelinks.open", request),
      card: async (request) => await ask("ws.sharelinks.card", request),
      named: async ({ slug }) => await ask("ws.sharelinks.named", { slug }),
      public: async () => await ask("ws.sharelinks.public"),
      take: async (request) => await ask("ws.sharelinks.take", request),
      cover: async ({ noteId, leaf }) => await ask("ws.sharelinks.cover", { noteId, leaf }),
    },
    // The website (`serveSite.js`): `by` is the signed-in person, whom the object checks is an owner or an editor.
    site: {
      revision: async () => await ask("ws.site.revision"),
      page: async (request) => await ask("ws.site.page", request),
      publish: async ({ by }) => await ask("ws.site.publish", { by }),
      switch: async ({ by, on }) => await ask("ws.site.switch", { by, on }),
    },
    // An outsider's grant judged in this object (`grantView.js`): the row it reaches, the names held, and a folder's children.
    grants: {
      view: async ({ userId, emails, blocked = [], noteId = null, path = null, list = false }) =>
        await ask("ws.grants.view", { userId, emails, ...(blocked.length > 0 ? { blocked } : {}), ...(noteId !== null ? { noteId } : { path }), ...(list ? { list: true } : {}) }),
    },
    // The control plane's forwarding ledger, whole, at its version (`workspaceStore/forwardingRows.js`).
    forwardingPut: async ({ version, entries }) => await ask("ws.forwarding.put", { version, entries }),
    // Folder icons and the workspace's own emoji (`workspaceStore/looksRows.js`), unjudged: the control plane filters.
    looks: {
      get: async () => await ask("ws.looks.get"),
      carry: async ({ icons, emoji }) => await ask("ws.looks.carry", { icons, emoji }),
      change: async (change) => await ask("ws.looks.change", change),
      filed: async ({ version }) => await ask("ws.looks.filed", { version }),
    },
    rules: {
      put: async (rules, audience = "member") => await ask("ws.rules.put", { rules, audience }),
      get: async (audience = "member") => await ask("ws.rules.get", { audience }),
    },
    apply: async ({ rows = [], removed = [], at = null, rules = {} }) => await ask("ws.apply", { rows, removed, at, rules }),
    // Write ops (`workspaceStore/writeOps.js`); `ask` names the workspace in every body.
    /** Whether a write of this client's left the originals of converted pages to be asked after (`notes/originalsTold.js`). */
    originalsDue: () => originalsDue,
    write: {
      wrote: async (record) => await written("ws.write.wrote", record),
      access: async (change) => await written("ws.write.access", change),
      // The originals of converted pages (`workspaceStore/pageCopies.js`): one tied to its note, and those still open.
      pageCopy: async (body) => await written("ws.write.pageCopy", body),
      originals: async (body = {}) => await ask("ws.write.originals", body),
      dropGrantee: async (body) => await written("ws.write.dropGrantee", body),
      narrowMoves: async (body) => await written("ws.write.narrowMoves", body),
      adopt: async (note) => await written("ws.write.adopt", note),
      sharing: async (body) => await written("ws.write.sharing", body),
      trash: async (body) => await written("ws.write.trash", body),
      restore: async (body) => await written("ws.write.restore", body),
      erase: async (body) => await written("ws.write.erase", body),
      move: async (body) => await written("ws.write.move", body),
      moveMany: async (body) => await written("ws.write.moveMany", body),
      // A folder's dragged order and its Sort setting (`workspaceStore/arrangeWrites.js`).
      arrange: async (body) => await ask("ws.write.arrange", body),
      meetingMonths: async (body) => await ask("ws.write.meetingMonths", body),
      folderJob: async (body) => await ask("ws.write.folderJob", body),
      // A group chat's home: its folders, its people and its words (`workspaceStore/chatHomeWrite.js`).
      chatHome: async (body) => await ask("ws.write.chatHome", body),
    },
    // A whole-note save's editing history, run in the object (`workspaceStore/collabReplace.js`).
    collab: {
      replace: async (fields) => await ask("ws.collab.replace", fields),
      // A live edit from the app's editor, committed in the object (`workspaceStore/collabReplace.js` `serveCollabCommit`).
      commit: async (fields) => await ask("ws.collab.commit", fields),
      // A note's Markdown and its editing history's text, for a read (`workspaceStore/collabRead.js`).
      read: async (fields) => await ask("ws.collab.read", fields),
      // Up to fifty of those reads, by path, in one call (`collabRead.js` `serveCollabReadMany`).
      readMany: async (fields) => await ask("ws.collab.readMany", fields),
      create: async (fields) => await ask("ws.create", fields),
      // A link's new note, once however often it is sent (`workspaceStore/linkedCreate.js`).
      createLinked: async (fields) => await ask("ws.createLinked", fields),
    },
    // A moved note's links, followed by the control plane's repair (`workspaceStore/moveLogCalls.js`).
    links: {
      waiting: async (fields = {}) => await ask("ws.links.waiting", fields),
      live: async (fields) => await ask("ws.links.live", fields),
      settle: async (fields) => await ask("ws.links.settle", fields),
      save: async (fields) => await ask("ws.links.save", fields),
      expire: async () => await ask("ws.links.expire"),
    },
    // An area's routines and its bots' week (`workspaceStore/routinesWatch.js`), at a reader's clearance.
    botsState: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false, scorecards = false, feedback = false, stops = false }) => await ask("ws.bots.state", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(scorecards === true ? { scorecards: true } : {}), ...(feedback === true ? { feedback: true } : {}), ...(stops === true ? { stops: true } : {}) }),
    // The live office (`workspaceStore/orgLive.js`): positions, obligations, bot status and recent mail, at a reader's
    // clearance; with `from` and `to`, a past window to replay.
    // Each bot's obligations over 24h or 7d (`workspaceStore/obligationLog.js`, SUPA-255), at a reader's clearance.
    obligationLog: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false, window = "24h", bot = null, position = null }) => await ask("ws.obligations.log", { scope, groups, audience, window, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(bot ? { bot } : {}), ...(position ? { position } : {}) }),
    orgLive: async ({ scope, groups = [], audience = "member", userId = null, seatRun = false, from = null, to = null }) => await ask("ws.org.live", { scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}), ...(from !== null && to !== null ? { from, to } : {}) }),
    // A bot's check-in: what waits for it, at that same clearance (`workspaceStore/botInbox.js`).
    // `waitMs` holds it until something new is owed, `after` is the cursor an earlier answer carried (`serveBotCheck.js`).
    botsCheck: async ({ bot, after = null, waitMs = 0, fullAfterMs = null, work = false, block = null, keepNotices = false, scope, groups = [], audience = "member", userId = null, seatRun = false }) =>
      await ask("ws.bots.check", { bot, ...(keepNotices === true ? { keepNotices } : {}), ...(work ? { work } : {}), ...(work && block ? { block } : {}), ...(after !== null ? { after } : {}), ...(waitMs > 0 ? { waitMs } : {}), ...(fullAfterMs !== null ? { fullAfterMs } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    // Handover notices an answer has shown this bot, by id (`botHandover.js` `told`).
    botsTold: async ({ bot, ids, scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.bots.told", { bot, ids, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    // Position mail (`workspaceStore/positionConversations.js`, SUPA-234): `action` is acts, inbox, candidates,
    // answerable or settle; every path judged at that same clearance.
    botsPosition: async ({ action, by, as = null, to = null, ref = null, human = false, scope, groups = [], audience = "member", userId = null, seatRun = false }) =>
      await ask("ws.bots.position", { action, by, ...(as ? { as } : {}), ...(to ? { to } : {}), ...(ref ? { ref } : {}), ...(human ? { human: true } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    // A bot's won't-reply close of what waits for it in one note, at that same clearance.
    botsFeedback: async ({ giver, to, kind, reason, path, link = null, scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.bots.feedback", { giver, to, kind, reason, path, ...(link ? { link } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    botsClose: async ({ bot, path, where = null, reason = null, scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.bots.close", { bot, path, ...(where ? { where } : {}), ...(reason ? { reason } : {}), scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    // A reader's comment items, a mention check, Subscribe or Mute, an item answered (`workspaceStore/serveComments.js`).
    comments: async (action, fields) => {
      if (!["inbox", "check", "follow", "answer", "maker"].includes(action)) throw new Error("not a comments call");
      return await ask(`ws.comments.${action}`, fields);
    },
    // One routine sent to its bot now, at that same clearance.
    botsRunNow: async ({ path, scope, groups = [], audience = "member", userId = null, seatRun = false }) => await ask("ws.bots.run_now", { path, scope, groups, audience, ...(userId ? { userId } : {}), ...(seatRun === true ? { seatRun: true } : {}) }),
    // Agent Mail from its rows (`workspaceStore/mailRows/`, SUPA-292): the five reads, and what a person last saw.
    // `{served: false}` where the rows are off, and the caller does what it did before.
    mailRows: {
      ask: async (fields) => await ask("ws.mailrows.ask", fields),
      seen: async (fields) => await ask("ws.mailrows.seen", fields),
      // The chats a person pinned, listed or changed (`mailRows/pins.js`).
      pin: async (fields) => await ask("ws.mailrows.pin", fields),
      // A topic or a chat they muted, or heard again (`mailRows/mute.js`).
      mute: async (fields) => await ask("ws.mailrows.mute", fields),
      // Their own asks put off until a time, or brought back (`mailRows/later.js`).
      later: async (fields) => await ask("ws.mailrows.later", fields),
      // For an owner: how far the rows' fill is, and the rows compared with the notes.
      status: async (fields) => await ask("ws.mailrows.status", fields),
      check: async (fields) => await ask("ws.mailrows.check", fields),
      // For an owner: the few mail notes whose old threads are next to leave (`mailRows/tidy.js`).
      tidy: async (fields) => await ask("ws.mailrows.tidy", fields),
      // Asks closed or answered from the Asks list (`askCloses.js`): what each one is, then its receipt.
      look: async (fields) => await ask("ws.mailrows.look", fields),
      settle: async (fields) => await ask("ws.mailrows.settle", fields),
      // Closed asks opened again (`asks/reopenAsks.js`): looked at, or put back.
      reopen: async (fields) => await ask("ws.mailrows.reopen", fields),
      // A person's standing rules for asks, and what they say of some (`asks/rules.js`).
      rules: async (fields) => await ask("ws.mailrows.rules", fields),
      // What a small model said of asks nobody answers, kept with them (`asks/unanswered.js`).
      aged: async (fields) => await ask("ws.mailrows.aged", fields),
      // Who each name asked into a group is (`mailRows/who.js`).
      who: async (fields) => await ask("ws.mailrows.who", fields),
    },
    // How much of each day the bots' server could take work (`workspaceStore/serverWatch.js`).
    machines: { uptime: async () => await ask("ws.machine.uptime", {}), projectDays: async () => await ask("ws.machine.projectDays", {}), cacheHours: async () => await ask("ws.machine.projectDays", { hourly: true }) },
    // Someone's asks with the facts an agent sorts them by (`workspaceStore/asks/list.js`), and the ones it looked at
    // and left for the person (`asks/looks.js`).
    asks: { list: async (fields) => await ask("ws.asks.list", fields), leave: async (fields) => await ask("ws.asks.leave", fields) },
    // A note's mail, read here (`workspaceStore/mailOps.js`): what is new for a mailbox, and an ask's held wait.
    mail: {
      since: async (fields) => await ask("ws.mail.since", fields),
      wait: async (fields) => await ask("ws.mail.wait", fields),
      // Read receipts (`workspaceStore/mailReads.js`): one read recorded, and a note's readers.
      read: async (fields) => await ask("ws.mail.read", fields),
      reads: async (fields) => await ask("ws.mail.reads", fields),
      // Which bot a connection is here (`workspaceStore/mailBots.js`).
      bind: async (fields) => await ask("ws.mail.bind", fields),
      unbind: async (fields) => await ask("ws.mail.unbind", fields),
      bound: async (fields) => await ask("ws.mail.bound", fields),
      // An AI connection's joins (`workspaceStore/mailJoins.js`, `mail/joins.js`).
      join: async (fields) => await ask("ws.mail.join", fields),
      box: async (fields) => await ask("ws.mail.box", fields),
      unjoin: async (fields) => await ask("ws.mail.unjoin", fields),
      handover: async (fields) => await ask("ws.mail.handover", fields),
      // How many logins the workspace holds, for an owner (`workspaceStore/botLogins.js`).
      logins: async (fields) => await ask("ws.botlogins.count", fields),
      // The open threads in some mail folders (`workspaceStore/mailThreadsOp.js`).
      threads: async (fields) => await ask("ws.mail.threads", fields),
      // Each line a bot sent to agent mail and how it was filed, and the tally per sender (`workspaceStore/mailRefusals.js`).
      urgent: async (fields) => await ask("ws.mail.urgent", fields),
      // A person's own line, staged with their account so their reply can clear what their position owes (`personLines.js`).
      person: async (fields) => await ask("ws.mail.person", fields),
      filed: async (fields) => await ask("ws.mail.filed", fields),
      tally: async (fields) => await ask("ws.mail.tally", fields),
      // Who a line reaches, and what one bot owes (`workspaceStore/mailReaders.js`, agent mail v2 changes 1 and 3).
      readers: async (fields) => await ask("ws.mail.readers", fields),
      waiting: async (fields) => await ask("ws.mail.waiting", fields),
      // A send's key, so a retry appends nothing (`workspaceStore/mailSendKeys.js`, SUPA-177).
      key: async (fields) => await ask("ws.mail.key", fields),
      // A bot pair note takes over its two old halves' inbox rows and marks (`workspaceStore/mailAdopt.js`).
      adopt: async (fields) => await ask("ws.mail.adopt", fields),
    },
    ...membershipClient(ask),
    state: async () => await ask("ws.state"),
    setHome: async (home, expectedHome = /** @type {string | undefined} */ (undefined)) => await ask("ws.home", { home, expectedHome }),
    setEncryption: async (state) => await ask("ws.encryption", { state }),
    markBackfilled: async (at) => await ask("ws.backfilled", { at }),
    // `readPath`: a member's fetch read beside the open (`readBeside.js` `readAhead`, `store/readAhead.js`).
    open: async (userId, { setupRead = false, audience = null, chatNames = null, readPath = null, room = null } = {}) =>
      await ask(
        "ws.open",
        setupRead === true
          ? { userId, setupRead: true }
          : audience === "guest"
            ? { userId, audience }
            : audience === "chat" && Array.isArray(chatNames)
              ? { userId, audience, chatNames }
              : { userId, ...(typeof readPath === "string" ? { read: { path: readPath } } : {}), ...(Array.isArray(room) ? { room } : {}) },
      ),
    // The sealed binding and no rules, for one picture of a published page (`store/objectBinding.js` `openedForPublishedPicture`).
    openForPicture: async () => await ask("ws.open", { audience: "picture" }),
    // The object's own word index (`searchIndex.js`): a search's queries, and a catch-up pass behind a response.
    search: async (asks) => await ask("ws.search", { asks }),
    searchBuild: async () => await ask("ws.search.build"),
    // How often notes are opened (`opens.js`): one open recorded, and a search's counts for the paths it found.
    opens: {
      record: async ({ path, who = null, by, surface, client = null, clientName = null, count = 1 }) =>
        await ask("ws.opens.record", { path, who, by, ...(surface ? { surface } : {}), client, clientName, count }),
      of: async (paths, who = null) => await ask("ws.opens.of", { paths, who }),
    },
    // The object's own meaning index (`meaningIndex.js`): the passages closest to a query's fingerprint, and a build.
    meaningQuery: async (vector, { tiers = null, prefix = "" } = {}) => await ask("ws.meaning.query", { vector, tiers, prefix }),
    meaningWarm: async () => await ask("ws.meaning.warm"),
    meaningBuild: async () => await ask("ws.meaning.build"),
    meaningSnippets: async (asks, chars) => await ask("ws.meaning.snippets", { asks, chars }),
    binding: {
      put: async ({ sealed, at, epoch }) => await ask("ws.binding.put", { sealed, at, epoch }),
      clear: async () => await ask("ws.binding.clear"),
    },
    // A personal workspace's object is its person's too (`workspaceStore/access.js`).
    access: personAccessClient(ask, workspaceId),
  };
}

/**
 * The membership half of the client (`access.js` `ACCESS_OPS`, served by `workspaceStore/serveMembers.js`).
 * `members` (keyed by `userId`) and `invites` (keyed by `id`) each have:
 * - `put(rows)` → `{kept}`: rows older than the ones held are skipped. `members.put(rows, {workspace: {slug, kind}})`
 *   names the workspace once, so each person's object can be told; it answers only once every person object took the
 *   change, and throws (the object answered `503 copy_behind`) while one is owed: the object sends it again, and the
 *   caller retries with the same `at`.
 * - `remove(keys, at)` → `{removed}`: tombstones at `at`; a removed member is refused here at once (home `object`).
 * - `list({after, limit})` → `{rows, next}`; `digest()` → `{count, sha}` (`access.js` `accessDigest`)
 * - `snapshot({epoch, rows, last, mode: "replace"|"merge"})`: a whole copy in pages; owes no person object
 * Plus `members.get(userId)` → `{member}`, `members.setHome("convex"|"object")` (`state().members.home`),
 * `members.flushReach()` → `{pending}`, and `invites.find(tokenHash)` → `{invite}`.
 */
function membershipClient(ask) {
  const table = (name, removeKey) => ({
    put: async (rows, extra = {}) => await ask(`ws.${name}.put`, { rows, ...extra }),
    remove: async (keys, at) => await ask(`ws.${name}.remove`, { [removeKey]: keys, at }),
    list: async ({ after = null, limit = 1000 } = {}) => await ask(`ws.${name}.list`, { after, limit }),
    digest: async () => await ask(`ws.${name}.digest`),
    snapshot: async ({ epoch, rows, last = false, mode = "replace" }) => await ask(`ws.${name}.snapshot`, { epoch, rows, last, mode }),
  });
  return {
    members: {
      ...table("members", "userIds"),
      get: async (userId) => await ask("ws.members.get", { userId }),
      // `{people}`: who each is here now and the names the rows give them (`bindingRows.js` `peopleAnswer`).
      names: async (userIds) => await ask("ws.members.names", { userIds }),
      // `{everyAccount}`: the names of the rows open to every account (`rowNames.js`), or null while it can't say.
      everyAccount: async () => await ask("ws.members.names", { everyAccount: true }),
      setHome: async (home) => await ask("ws.access.home", { home }),
      flushReach: async () => await ask("ws.reach.flush"),
    },
    // Who the groups and addresses on this workspace's rows are (`workspaceStore/grantFacts.js`).
    grantFacts: {
      put: async (rows, at) => await ask("ws.grantFacts.put", { rows, at }),
      // `{groups: [{id, rows}], emails}`: the groups and addresses those rows name now (`workspaceStore/namedHere.js`).
      named: async () => await ask("ws.access.named"),
      // `{outside, ids}`: whether `path` is shared with anybody outside the workspace.
      outside: async (path, links = false) => await ask("ws.access.outside", { path, ...(links ? { links } : {}) }),
    },
    invites: { ...table("invites", "ids"), find: async (tokenHash) => await ask("ws.invites.find", { tokenHash }) },
  };
}
