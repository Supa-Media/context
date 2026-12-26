/**
 * An area's routines and its bots' week, asked of the workspace object that keeps them (`workspaceStore/areaRoutines.js`),
 * for a session that reads that object (`objectReader`). `null` where it does not; `state()` answers `null` where the
 * object did not serve it, and a reader then says nothing about runs or budgets rather than guessing.
 */
import { speakersOf } from "../tools/notes/botCards.js";
import { objectReader } from "./objectLookup.js";

/** What a check-in's answer carries on to `orient/botCheck.js`, from one the object served. */
function checkAnswerOf(answer) {
  const previousAt = typeof answer.previousAt === "number" && Number.isFinite(answer.previousAt) ? answer.previousAt : null;
  const cursor = Number.isSafeInteger(answer.cursor) && answer.cursor >= 0 ? answer.cursor : null;
  const missed = answer.missed && Array.isArray(answer.missed.lines) ? { lines: answer.missed.lines, more: Number(answer.missed.more) || 0 } : null;
  // Asks it holds for others and its own asks needing a look (`workspaceStore/askStates.js`), when there are any.
  const held = Array.isArray(answer.asksHeld) && answer.asksHeld.length > 0 ? { held: answer.asksHeld } : {};
  const sent = Array.isArray(answer.sent) && answer.sent.length > 0 ? { sent: answer.sent } : {};
  // The asks waiting on the person it assists (`workspaceStore/asks/forPerson.js`).
  const forPeople = Array.isArray(answer.forPeople) && answer.forPeople.length > 0 ? { forPeople: answer.forPeople } : {};
  // What it asked that closes for want of a reply (`workspaceStore/asks/unanswered.js`).
  const unanswered = Array.isArray(answer.unanswered?.asks) ? { unanswered: answer.unanswered } : {};
  // The unfinished projects it owns or builds (`workspaceStore/ownedProjects.js`).
  const projects = Array.isArray(answer.projects) && answer.projects.length > 0 ? { projects: answer.projects } : {};
  // Asks about finished projects that this check-in closes (`workspaceStore/asks/finishedAsks.js`).
  const finished = Array.isArray(answer.finished) && answer.finished.length > 0 ? { finished: answer.finished } : {};
  // Idle bots and unstarted projects, for their manager (`workspaceStore/assignWork.js`).
  const assign = Array.isArray(answer.assign?.projects) ? { assign: answer.assign } : {};
  return { items: Array.isArray(answer.items) ? answer.items : [], previousAt, cursor, ...(typeof answer.blocked === "boolean" ? { blocked: answer.blocked } : {}), ...(typeof answer.handTo === "string" ? { handTo: answer.handTo } : {}), ...(Array.isArray(answer.taskBlocks) && answer.taskBlocks.length > 0 ? { taskBlocks: answer.taskBlocks } : {}), ...(missed ? { missed } : {}), ...(Array.isArray(answer.handovers) && answer.handovers.length > 0 ? { handovers: answer.handovers } : {}), ...held, ...sent, ...forPeople, ...unanswered, ...finished, ...projects, ...assign, ...(answer.fulfillment && typeof answer.fulfillment === "object" ? { fulfillment: answer.fulfillment } : {}) };
}

/**
 * `{trip: {waited, worked}}` in ms for a check-in sent at `sentAt`: until the object began the call, and from then to its
 * answer here. The way on the wire is in each. The two are across two machines' clocks, so a skew moves time between
 * them, never their sum. Nothing from an object that does not say when it began.
 */
const tripOf = (answer, sentAt) => (Number.isFinite(answer?.arrived) ? { trip: { waited: answer.arrived - sentAt, worked: Date.now() - answer.arrived } } : {});

/**
 * @param {Parameters<typeof objectReader>[0]} options
 * @returns {{state: () => Promise<{week: string, routines: object[], usage: object[]}|null>} | null}
 */
export function objectFirstBots(options) {
  const reader = objectReader(options);
  if (reader === null || typeof reader.client?.botsState !== "function") return null;
  const { client, judged, log, workspaceId } = reader;
  return {
    async state({ scorecards = false, feedback = false } = {}) {
      try {
        const answer = await client.botsState({ ...judged, ...(scorecards === true ? { scorecards: true } : {}), ...(feedback === true ? { feedback: true } : {}) });
        return answer?.served === true
          ? { week: answer.week, routines: answer.routines ?? [], usage: answer.usage ?? [], checks: answer.checks ?? [], inbox: answer.inbox ?? [], ...(Array.isArray(answer.scorecards) ? { scorecards: answer.scorecards } : {}), ...(Array.isArray(answer.feedback) ? { feedback: answer.feedback } : {}) }
          : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * A bot's check-in (`workspaceStore/botInbox.js`): `{items, previousAt, cursor, missed?}` it may read, or null where
     * unserved. `waitMs` holds it until something new is owed; `after` is an earlier answer's cursor
     * (`workspaceStore/serveBotCheck.js`). `id` is the check-in's own: asked again with the same one, because the
     * first answer was lost, it says what the first did (`workspaceStore/checkTries.js`). `once`: the object looks
     * each thing up once (`workspaceStore/readOnce.js`). `trip` is where the time went (`tripOf`).
     */
    async check(bot, { after = null, waitMs = 0, fullAfterMs = null, work = false, block = null, id = null, once = false, keepNotices = false } = {}) {
      if (typeof client.botsCheck !== "function") return null;
      try {
        const sentAt = Date.now();
        const answer = await client.botsCheck({ ...judged, bot, after, waitMs, fullAfterMs, ...(work ? { work } : {}), ...(work && block ? { block } : {}), ...(id !== null ? { id } : {}), ...(once ? { once } : {}), ...(keepNotices ? { keepNotices } : {}) });
        const trip = waitMs > 0 ? {} : tripOf(answer, sentAt);
        if (work && !Array.isArray(answer?.items)) return null;
        if (answer?.served !== true) return null;
        return { ...trip, ...checkAnswerOf(answer) };
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * A check-in whose binding the object finds itself, in one trip (`workspaceStore/serveBotCheckIn.js`), for `asked`
     * on `actor`'s own grant: `{bot, answer}`, `{bot, stale}` with the lifecycle sheets to hand over before the check,
     * `{refused: true}` where it would not say yes, or null where unserved. Only the first records a check-in.
     */
    async checkIn(asked, { actor, after = null, fullAfterMs = null, work = false, id = null, once = false, cardAnswerOff = false, keepNotices = false }) {
      if (typeof client.botsCheckIn !== "function" || typeof actor?.grantId !== "string" || actor.grantId === "") return null;
      try {
        const sentAt = Date.now();
        const answer = await client.botsCheckIn({ ...judged, asked, grantId: actor.grantId, clientId: actor.clientId ?? null, names: speakersOf({ actor }), after, fullAfterMs, ...(cardAnswerOff ? { cardAnswerOff } : {}), ...(work ? { work } : {}), ...(id !== null ? { id } : {}), ...(once ? { once } : {}), ...(keepNotices ? { keepNotices } : {}) });
        const trip = tripOf(answer, sentAt);
        if (answer?.served !== true) return null;
        if (typeof answer.bot !== "string" || answer.bot === "") return { refused: true };
        if (Array.isArray(answer.stale)) return { bot: answer.bot, stale: answer.stale.filter((path) => typeof path === "string") };
        return Array.isArray(answer.check?.items) ? { bot: answer.bot, answer: { ...trip, ...checkAnswerOf(answer.check) } } : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * Marks the handover notices an answer showed `bot` as told (`workspaceStore/botHandover.js` `told`). Never throws:
     * a notice left unmarked is shown again at the next check-in.
     */
    async told(bot, ids) {
      if (typeof client.botsTold !== "function") return;
      try {
        await client.botsTold({ ...judged, bot, ids });
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
      }
    },
    /** Lifecycle sheets this reader may open whose saves the object has not read (`lifecycleAsks.js`): paths, or []. */
    async lifecycleStale() {
      if (typeof client.lifecycle?.stale !== "function") return [];
      try {
        const answer = await client.lifecycle.stale({ ...judged });
        return answer?.served === true && Array.isArray(answer.paths) ? answer.paths.filter((path) => typeof path === "string") : [];
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return [];
      }
    },
    /** Each bot's obligations over 24h or 7d (`workspaceStore/obligationLog.js`) at this reader's clearance, or null where unserved. */
    async obligationLog({ window = "24h", bot = null, position = null } = {}) {
      if (typeof client.obligationLog !== "function") return null;
      try {
        const answer = await client.obligationLog({ ...judged, window, bot, position });
        if (answer?.served !== true) return null;
        const { served: _served, ...rest } = answer;
        return rest;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * The live office (`workspaceStore/orgLive.js`) at this reader's clearance, or null where unserved; with `from` and
     * `to`, `{replay}` or `{error: "bad_window"}`.
     */
    async orgLive({ from = null, to = null } = {}) {
      if (typeof client.orgLive !== "function") return null;
      try {
        const answer = await client.orgLive({ ...judged, from, to });
        if (answer?.served !== true) return null;
        const { served: _served, ...rest } = answer;
        return rest;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /** Names open lifecycle steps wait on that reach no inbox, in sheets this reader may open: `[{path, step, stepName, name}]`. */
    async lifecycleUnknown() {
      if (typeof client.lifecycle?.unknown !== "function") return [];
      try {
        const answer = await client.lifecycle.unknown({ ...judged });
        return answer?.served === true && Array.isArray(answer.unknown) ? answer.unknown : [];
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return [];
      }
    },
    /** Of lifecycle owner names, the ones that reach no inbox (`lifecycleAsks.js` `unreached`), or null where unserved. */
    async lifecycleUnreached(names) {
      if (typeof client.lifecycle?.unreached !== "function") return null;
      try {
        const answer = await client.lifecycle.unreached({ names });
        return answer?.served === true && Array.isArray(answer.unreached) ? answer.unreached.filter((name) => typeof name === "string") : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /** One lifecycle sheet's text handed over: `{watched, open, added, dropped, unknown}`, or null where unserved. */
    async lifecycleSaved(path, text, { etag = null, sealed = false } = {}) {
      if (typeof client.lifecycle?.saved !== "function") return null;
      try {
        const answer = await client.lifecycle.saved({ ...judged, path, text, ...(typeof etag === "string" ? { etag } : {}), ...(sealed === true ? { sealed: true } : {}) });
        return answer?.served === true ? answer : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * A won't-reply close: `{closed, pinned}`, the items that left the bot's queue and the lifecycle steps pinned there
     * that did not (`lifecycleAsks.js` `pinnedIn`), or null where unserved.
     */
    async close(bot, path, { where = null, reason = null } = {}) {
      if (typeof client.botsClose !== "function") return null;
      try {
        const answer = await client.botsClose({ ...judged, bot, path, where, reason });
        return answer?.served === true ? { closed: Number(answer.closed) || 0, pinned: Array.isArray(answer.pinned) ? answer.pinned : [] } : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /**
     * Position mail (SUPA-234, `workspaceStore/positionConversations.js`): the object's answer to one action (`acts`,
     * `inbox`, `candidates`, `answerable`, `settle`) for `by`, or null where unserved.
     */
    async position(action, { by, as = null, to = null, ref = null, human = false }) {
      if (typeof client.botsPosition !== "function") return null;
      try {
        const answer = await client.botsPosition({ ...judged, action, by, as, to, ref, human });
        if (answer?.served !== true) return null;
        const { served: _served, ...rest } = answer;
        return rest;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /** A bot's kudos or critique: `{given, why?}`, or null where unserved. */
    async feedback({ giver, to, kind, reason, path, link = null }) {
      if (typeof client.botsFeedback !== "function") return null;
      try {
        const answer = await client.botsFeedback({ ...judged, giver, to, kind, reason, path, link });
        return answer?.served === true ? { given: answer.given === true, ...(typeof answer.why === "string" ? { why: answer.why } : {}) } : null;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return null;
      }
    },
    /** One routine sent now: its outcome, null for no routine this reader sees, or undefined where unserved. */
    async runNow(path) {
      if (typeof client.botsRunNow !== "function") return undefined;
      try {
        const answer = await client.botsRunNow({ ...judged, path });
        return answer?.served === true ? (answer.outcome ?? null) : undefined;
      } catch (error) {
        log("workspace_object_bots_failed", { workspaceId, error: error?.name ?? "Error" });
        return undefined;
      }
    },
  };
}
