/**
 * Bot logins whose connection has ended, taken off (`mailBots.js` keeps them). A workspace holds at most `MAX_BOUND`,
 * and a row used to go only when its own connection unbound itself, so a bot that signed in again and again on new
 * connections filled the table until the next one was refused (SUPA-292, 2026-12-23).
 *
 * A login is kept in the workspace's object and its connection in its person's own object (`personRows.js`), so
 * neither can tell alone:
 *
 *   - **Revoked**: the person's object says so at once to every workspace the person is in (`tellRevoked`), whichever
 *     door revoked it. A workspace that did not hear it finds out at its next clearing.
 *   - **Expired or gone**: the workspace asks its members' own objects about the connections it holds logins for
 *     (`clear`): once a day, and at once when a bot would be refused for want of room. The first run is the one that
 *     clears what was left behind before this existed.
 *
 * An access token past its time is not an ended connection: an AI client refreshes it (`personRows.js` `ended`). A
 * connection nobody answers for is kept unless every member's object answered, and none holds it. Nothing is guessed.
 */

import { ACCESS_HOMES, ACCESS_OPS } from "./access.js";
import { MAX_BOUND, mailBots } from "./mailBots.js";
import { CONSOLE_CLIENT_ID, CONTROL_PLANE_CLIENTS } from "./personRows.js";

export const BOT_LOGIN_OPS = Object.freeze({
  /** The gateway's, for an owner: `{logins, limit, cleared}`, counts and never a name or an id. */
  COUNT: "ws.botlogins.count",
  /** A person object's: `{grantIds}` it has just revoked. */
  RELEASE: "ws.botlogins.release",
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** How soon a clearing some member's object did not answer is tried again. */
export const RETRY_MS = 60 * 60 * 1000;
/** The least time between two clearings a full table asks for, so a refused bot trying again costs nothing. */
export const FULL_GAP_MS = 60 * 1000;
/** How long one member's object may take to answer, and how many are asked at once. */
const ANSWER_MS = 5_000;
const AT_ONCE = 6;
const META = "botLogins";

/** Ids and counts only. */
const say = (store, event, fields) => (typeof store.log === "function" ? store.log(event, fields) : console.log(JSON.stringify({ event, ...fields })));

const within = (work, ms) => {
  let timer;
  const late = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("late")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
};

/** The workspace's side. `bots` is `mailBots(sql)`; `store` the workspace object's. */
export function botLogins(store, bots, { now = () => Date.now(), answerMs = ANSWER_MS } = {}) {
  let running = null;
  const last = () => store.members.getMeta(META);

  /** What one member's own object says about `grantIds`; throws when it did not answer. */
  async function ask(member, grantIds) {
    if (member.personalWorkspaceId === store.rows.workspaceId()) return store.person.ended(grantIds, now());
    const person = store.reach(member.personalWorkspaceId);
    if (person === null) throw new Error("no person object");
    return await within(person.call(ACCESS_OPS.CONNECTIONS_ENDED, { personalWorkspaceId: member.personalWorkspaceId, grantIds }), answerMs);
  }

  /**
   * What every member's own object says about `grantIds`: `{gone(id), silent, members}`. Gone is a connection one of
   * them says ended, or that none holds when every one of them answered; anything else is kept.
   */
  async function askAll(grantIds) {
    const page = store.members.list("members", {});
    const ended = new Set();
    const live = new Set();
    let silent = 0;
    // Only a workspace whose own object decides its members knows them all.
    let everyone = store.members.home() === ACCESS_HOMES.OBJECT && page.next === null && page.rows.length > 0;
    const queue = grantIds.length === 0 ? [] : [...page.rows];
    await Promise.all(
      Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
        for (let member = queue.shift(); member !== undefined; member = queue.shift()) {
          try {
            const answer = await ask(member, grantIds);
            if (!Array.isArray(answer?.ended) || !Array.isArray(answer.live)) throw new Error("no answer");
            for (const id of answer.ended) ended.add(id);
            for (const id of answer.live) live.add(id);
            if (answer.all !== true) everyone = false;
          } catch {
            silent += 1;
            everyone = false;
          }
        }
      }),
    );
    return { said: (id) => !live.has(id) && ended.has(id), gone: (id) => !live.has(id) && (ended.has(id) || everyone), silent, members: page.rows.length };
  }

  async function run() {
    const at = now();
    const before = bots.count();
    const held = bots.connections();
    const { gone, silent, members } = await askAll(held.map((each) => each.grantId));
    // A connection that bound again while the members were asked is newer than what was read, and stays.
    for (const { grantId, at: boundAt } of held) if (gone(grantId)) bots.release(grantId, boundAt);
    const cleared = { at, before, after: bots.count(), silent };
    store.members.setMeta(META, cleared);
    if (before > 0) say(store, "bot_logins_cleared", { workspaceId: store.rows.workspaceId(), before, after: cleared.after, members, silent });
    return cleared;
  }

  const clear = () => (running ??= run().finally(() => (running = null)));

  return {
    clear,
    /**
     * What the members' own objects say of `grantIds` (`mailJoins.js`): `said(id)` one of them ended it, `gone(id)`
     * that or every one of them answered and none holds it, which only tells of a member's connection, never a guest's.
     */
    ask: askAll,
    /** When the next clearing is due, or null while no bot is signed in here. */
    wake() {
      if (bots.count() === 0) return null;
      const held = last();
      return held === null ? now() : held.at + (held.silent > 0 ? RETRY_MS : DAY_MS);
    },
    /** A full table: clear it now, unless that was just done. */
    async makeRoom() {
      const held = last();
      if (held === null || running !== null || now() - held.at >= FULL_GAP_MS) await clear();
    },
    release(grantIds) {
      if (!Array.isArray(grantIds) || grantIds.length > MAX_BOUND) return { released: 0 };
      const before = bots.count();
      for (const grantId of grantIds) bots.release(grantId);
      return { released: before - bots.count() };
    },
    /**
     * How many logins are held, and what the last clearing found, for an owner: judged here as well as in the gateway,
     * where this object decides its members. Never a name, a bot or a connection's id.
     */
    count({ scope, audience = "member", userId = null }) {
      const owns = store.members.home() !== ACCESS_HOMES.OBJECT || store.members.member(userId)?.role === "owner";
      if (scope !== "private" || audience !== "member" || !owns) return { served: true, ok: false, reason: "owner" };
      const held = last();
      return { served: true, ok: true, logins: bots.count(), limit: MAX_BOUND, cleared: held === null ? null : { at: held.at, before: held.before, after: held.after } };
    },
  };
}

/** The answer to one of the ops above, or null for any other. */
export function serveBotLogins(store, op, fields) {
  if (op !== BOT_LOGIN_OPS.COUNT && op !== BOT_LOGIN_OPS.RELEASE) return null;
  if (!store.botLogins) return { served: false };
  return op === BOT_LOGIN_OPS.COUNT ? store.botLogins.count(fields) : { served: true, ...store.botLogins.release(fields.grantIds) };
}

/** Gives a workspace object its bot logins' upkeep, both sides of it. `later(work)` outlives the call that began it. */
export function keepBotLogins(store, { later }) {
  store.mailBots ??= mailBots(store.sql);
  store.botLogins = botLogins(store, store.mailBots);
  tellRevoked(store, { later });
}

/** Clients that are never bound as a bot, whose revocations are nobody's news: the app itself, and Tex's own sessions. */
const neverBound = (clientId) => clientId === CONSOLE_CLIENT_ID || CONTROL_PLANE_CLIENTS.has(clientId);

/**
 * The person's side: a connection just revoked here is told to every workspace the person is in, since a connection can
 * be bound as a bot in any of them. Best effort: one that did not hear it clears the login within a day.
 */
export function tellRevoked(store, { later }) {
  store.person.onRevoked((row) => {
    if (neverBound(row.clientId)) return;
    const own = store.rows.workspaceId();
    const places = new Set([row.workspaceId, ...store.person.live("reach").flatMap((each) => (typeof each.workspaceId === "string" ? [each.workspaceId] : []))]);
    if (places.delete(own)) store.botLogins?.release([row.grantId]);
    const told = [...places].map(async (workspaceId) => {
      const there = store.reach(workspaceId);
      if (there !== null) await within(there.call(BOT_LOGIN_OPS.RELEASE, { workspaceId, grantIds: [row.grantId] }), ANSWER_MS);
    });
    later(
      Promise.allSettled(told).then((answers) => {
        const missed = answers.filter((answer) => answer.status === "rejected").length;
        if (missed > 0) say(store, "bot_login_release_missed", { grantId: row.grantId, told: answers.length, missed });
      }),
    );
  });
}
