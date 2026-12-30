/**
 * The per-request store's request-scoped parts, laid on it once it is open:
 * the search budget and settings, link and image calls, deferral, the
 * presence rooms, and the reporters that tell the control plane what
 * happened behind the response. Moved out of `route.js` so the MCP entry
 * point (`mcpRoute.js`) and every other transport route lay the same ones.
 */

import { attachLinkCalls } from "./routing.js";
import { attachChangeReporters } from "../controlPlane/changeReporters.js";
import { sendCounters } from "../usage/batch.js";
import { markPersonActive } from "../usage/mark.js";
import { countPersonNote, countPersonUse } from "../observability/callCounts.js";
import { deferredWork } from "../mcp/usage.js";
import { macLinkFor } from "../communications/macLink.js";
import { textsCleared } from "../communications/messagesBackup.js";
import { searchBudgetFor } from "../search/budget.js";
import { searchSettingsFor } from "../search/settings.js";
import { benchSearchConfigFor } from "../search/config/benchDraft.js";
import { attachImageUploads } from "../notes/imageUploads.js";
import { dataSyncStubFor } from "../data/sync/aboutStatus.js";
import { batchReadsOn } from "./batchReads.js";
import { noteDatesOn } from "../notes/addedDates.js";
import { decisionReviews, scheduleDecisionSweep } from "../projects/decisionSweep.js";
import { authorityPreviewEnabled, runProjectAuthority } from "../tools/projectAuthority.js";
import { MARKDOWN_READS_FLAG } from "../projects/markdownRead.js";
import { flagOn } from "../flags.js";
import { ownWorkspaceSession } from "../tools/ownWorkspaceSession.js";
import { texRecentTurns } from "../texStore/texViews.js";
import { DESK_LEDGER } from "../../../../packages/shared/src/texContract/texStoreNames.cjs";

export function decorateRequestStore(store, { session, env, controlPlane, ctx, request, origin }) {
  // The deployment's search budget rides the per-request store the way
  // `store.actor` does: the tool layer never sees `env`, and the store dies
  // with the request, so a reused isolate carries nothing across tenants.
  store.searchSubrequestBudget = searchBudgetFor(env);
  // And the deployment's search settings (`search/settings.js`), on the
  // same terms; a texting setup may lay its own over them for one turn.
  store.searchSettings = searchSettingsFor(env);
  // The workspace's sync object, asked for a data source's sync line on a read (`data/sync/aboutStatus.js`): the
  // same way, a function of the binding and never the binding itself.
  store.dataSyncStub = dataSyncStubFor(env);
  // Whether this workspace's object reads go in as few calls as they can (`http/batchReads.js`): request-scoped too.
  store.batchReads = batchReadsOn(env, session);
  // Whether a save adds a missing `created` and `modified` to a note (`notes/addedDates.js`, `CONTEXT_NOTE_DATES`).
  store.addDates = noteDatesOn(env, session);
  // A bench run's draft search config (`search/config/benchDraft.js`): only ever set in a bench environment.
  const benchConfig = benchSearchConfigFor(env);
  if (benchConfig) store.searchConfig = benchConfig;
  // And a bench waits for the reranker however long it takes (`search/config/nodes.js` `rerankStep`).
  if (env?.BENCH_WORLD === true) store.waitsForRerank = true;
  attachLinkCalls(store, session, controlPlane, env);
  attachImageUploads(store, session, controlPlane, origin, env);
  // The person's newest texts with Tex, rendered by Tex's Worker from their own chat's ledger (`texStore/texViews.js`), for a
  // report they file by text (`tools/reportGate.js`): again a function of the binding, never the binding itself.
  store.texRecentTurns = async (turns) => await texRecentTurns(env, ownWorkspaceSession(session) && typeof store.texLedger === "function" ? store.texLedger(null) : null, DESK_LEDGER.chat, turns);
  // The person's texts (`tools/texts.js`), for their own personal workspace's owner only.
  if (textsCleared(session)) Object.defineProperty(store, "texts", { value: Object.freeze({ cleared: true, reader: session.actorClientName ?? null, mac: macLinkFor(env, session.workspaceId) }) });
  // The one way anything in this worker gets to keep working after the
  // response has gone out. Request-scoped like the budget above, and the
  // credential inside `store` never outlives the request either: an
  // extended request is still one request, which is the line "never cache
  // a decrypted credential across requests" draws.
  //
  // Absent on any host that gives no `ctx` — the suite's direct
  // `worker.fetch(request, env)` calls, a self-host shim — and every caller
  // therefore treats deferral as an optimisation it may not get, never as
  // where the work happens.
  store.defer =
    ctx && typeof ctx.waitUntil === "function"
      ? (work) => ctx.waitUntil(deferredWork(work))
      : null;
  if (authorityPreviewEnabled(store)) {
    store.sweepProjectDecisions = (bot) => scheduleDecisionSweep({ store, session, bot });
    // Read-only and the gateway's own: the chart is read from notes' stored Markdown (`projects/markdownRead.js`, SUPA-274).
    store.mailPositionChart = (forDelivery) =>
      runProjectAuthority(session, store, { action: "chart", forDelivery }, { markdownReads: flagOn(session, MARKDOWN_READS_FLAG) });
    store.projectDecisionReviews = (bot) => decisionReviews({ store, session, bot });
  }
  // The bucket's backup copy of every save is written behind the response too (`store/workspaceRouting.js`), as
  // `workspace-objects.md` says: before this the session store had no deferral and awaited it on every save.
  if (store.backupBehind) store.backupBehind.defer = store.defer;

  /*
    **The room to tell when a tool writes a note somebody has open.**

    An MCP client writing `1-projects/foo.md` while two people are editing
    it in the console is the case this product is for — the agent that
    saves what a session decided, into a note somebody is reading. Without
    this the console learns about that write at the next reload, or worse,
    at the conflict its own save raises.

    The binding rather than a room: which room depends on the note, and is
    resolved at the moment of the write. Null on a deployment without
    presence, where every tool behaves exactly as it did before this
    existed.
  */
  store.presenceRooms = env.PRESENCE_ROOM ?? null;

  /*
    The model behind this connection, where the client says: the desktop
    app names the one it launched Claude Code with. A label for the usage
    breakdown and nothing else, normalized to a closed shape by the control
    plane; no MCP client is required to send it.
  */
  const declaredModel = request.headers.get("X-Context-Model");
  if (declaredModel) store.usageModel = declaredModel.slice(0, 128);

  /**
   * Count a thing that happened, behind the response and never in front of
   * it.
   *
   * Request-scoped like `store.defer` above and for the same reason: the
   * tool layer never sees `env` or the control plane, so a reused isolate
   * carries nothing across tenants.
   *
   * Two properties, both of which are the whole point:
   *
   *  - **It cannot fail a request.** The report is deferred where the host
   *    can defer and dropped where it cannot — never awaited, never
   *    retried, and its rejection is swallowed here rather than at each
   *    call site, so there is one place this promise can throw from and it
   *    does not.
   *  - **It carries a name and a number.** The metric names are the
   *    control plane's closed vocabulary; the workspace is one this
   *    request already resolved a grant to. Nothing about *what* the call
   *    was — no path, no query, no title — is in the shape at all. Adding
   *    one would make this a record of what somebody wrote, which their
   *    own bucket already holds and we deliberately do not.
   */
  store.reportUsage = (events) => {
    // A function is a report to build later (`reportBoundaryUsage`): it
    // tokenizes, so it runs a macrotask after the response, never before.
    const lazy = typeof events === "function";
    if (!lazy && (!Array.isArray(events) || events.length === 0)) return;
    // **The deferral is checked before the request is built, not after.**
    // A host with no `waitUntil` has nothing keeping the invocation alive
    // past the response, so a `fetch` started here is one the runtime may
    // cancel at any point — a request that costs a subrequest, may or may
    // not arrive, and cannot be observed either way. Not starting it is the
    // honest version of "this host does not report", and it is the one
    // place in this worker where "cannot defer" means "do not do the
    // work": an index nobody builds is a broken product, and a figure
    // nobody counts is a slightly emptier dashboard.
    if (typeof store.defer !== "function") return;
    try {
      const sent = lazy
        ? new Promise((resolve) => setTimeout(resolve, 0))
            .then(events)
            .then(({ events: counted = [], hourly = [] } = {}) =>
              sendCounters(env, controlPlane, counted, hourly),
            )
        : sendCounters(env, controlPlane, events);
      store.defer(
        sent.catch(() => {
          // A counter that could not be written changes nothing about the
          // answer that has already gone out.
        }),
      );
    } catch {
      // A host whose `waitUntil` refuses the work simply does not report.
    }
  };

  /**
   * That this connection's person did something the Context usage source counts today: `wrote` (a note saved in
   * the app) or `called` (an AI client of theirs called a tool). Behind the response, under `reportUsage`'s rule:
   * a mark nobody records changes nothing about the answer. What crosses is the person's MAC (`usage/person.js`)
   * and the word, never the account, the tool or the note; the day is the control plane's.
   */
  store.markPersonActive = (kind) => markPersonActive(store, session, env, controlPlane, kind);

  /** One note this connection's person created or changed, as an Analytics Engine point by their account id (`observability/callCounts.js`). */
  store.countPersonNote = (action) => countPersonNote(env, { userId: session?.actorUserId, clientId: session?.actorClientId }, action);
  /** A note this person (or an AI client of theirs) read, or the MCP tokens of one call, as a point by account id. */
  store.countPersonUse = (kind, what, n) => countPersonUse(env, { userId: session?.actorUserId, clientId: session?.actorClientId }, kind, what, n);

  /**
   * How far this context's search projection has got.
   *
   * Request-scoped like `store.reportUsage`, and bound to the workspace
   * *this store reaches* rather than to the connection's default — a
   * cross-context call projects the context it was routed to, and a
   * progress figure filed against the wrong tenant is a census of somebody
   * else's notes on somebody's settings screen.
   *
   * Unlike `reportUsage` it is not gated on `store.defer`. The projection
   * pass is already behind the response wherever it can be, and on a host
   * that cannot defer it runs inline and awaited — so there is always a
   * live invocation around this call, and the case `reportUsage` declines
   * (a fetch nothing keeps alive) does not arise.
   */
  store.reportSearchIndexProgress = (progress) =>
    controlPlane.reportSearchIndexProgress({
      ...progress,
      workspaceId: session.workspaceId,
    });

  // That this connection just fetched `tools/list`, against its own grant
  // (the token is the proof, as for the session). Deferred and dropped
  // where it cannot be, the trade `reportUsage` makes: a stamp that is
  // lost only means `orient` repeats some tool news next time.
  store.reportToolsListed = () => {
    if (typeof store.defer !== "function") return;
    try {
      store.defer(controlPlane.reportToolsListed(session.accessToken).catch(() => {}));
    } catch {
      // A host whose `waitUntil` refuses the work simply does not report.
    }
  };

  /**
   * That something landed in this context's `activity.md`, and at which
   * tier; and that its file tree changed, for which audiences. See
   * `attachChangeReporters`, which `openContext` below calls too.
   *
   * Bound to the workspace this store reaches, like the progress reporter
   * above and for the same reason: a cross-context write lights the dot on
   * the context it was written into, never on the one the client happened
   * to connect to.
   *
   * Deferred where the host can, and dropped where it cannot — the same
   * trade `reportUsage` makes, and the same reasoning: a dot that does not
   * light is a slightly quieter console, and a fetch nothing keeps alive
   * is a subrequest spent on nothing. The line is in the customer's bucket
   * either way, which is where it matters.
   */
  attachChangeReporters(store, session.workspaceId, controlPlane, { env });

  /**
   * That a form on this context just took an answer.
   *
   * The gateway's half of "anytime there is a submission". The console and
   * a published collect link both write through `runFileOperation`, which
   * schedules the notification itself; a submission through `submit_form`
   * never touches the control plane, so without this line an AI client
   * filing a bug report would be the one way of answering a form that told
   * nobody.
   *
   * Bound to the workspace this store reaches, like the progress reporter
   * above and for the same reason: a cross-context submission notifies the
   * context it was written into, never the one the client connected to.
   *
   * Deferred where the host can and dropped where it cannot — the trade
   * `reportUsage` makes, with the same reasoning. The answer is in the
   * customer's bucket either way; what is lost on a host with no
   * `waitUntil` is a message, not a response. It never throws into the
   * tool call for the same reason it is deferred at all: a mail provider
   * having a bad afternoon must not turn a stored answer into an error.
   */
  store.reportFormSubmission = (submission) => {
    const send = controlPlane
      .notifyFormSubmission(session.workspaceId, submission)
      .catch(() => {});
    if (typeof store.defer !== "function") return;
    try {
      store.defer(send);
    } catch {
      // A host whose `waitUntil` refuses the work simply does not report.
    }
  };
}
