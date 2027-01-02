/**
 * A comment that asks a position (SUPA-236, `@supa projects/position-approvals/brief.md`): `@role:pos-3`, or the
 * position's older slug, in a comment reaches whoever works that position now, and goes on doing so after a handover.
 *
 * - **Held by the position.** The item (`commentPings.js`) is kept for `role:pos-3` and the obligation (`obligations.js`,
 *   source `comment`) is owed by `pos-3`. Neither names a holder, so a handover writes nothing: the next read finds the
 *   new holder in the org chart, and the former one stops finding it.
 * - **Who works it** is role mail's answer (`positionMail.js` `deliveryOf`): a bot that holds it; for a person's position,
 *   that person and the assistant with their `mail` power; for a vacancy, the first held position above it.
 * - **Only a receipt clears it**: a reply in that thread by whoever works the position now, or the thread resolved. A
 *   comment anywhere else in the note, or a former holder's reply, clears nothing, and no words in a comment are a vote.
 * - **Access is the note's.** Being asked opens nothing: every list reads at its own reader's clearance.
 *
 * Off unless `CONTEXT_COMMENT_ROLES` covers the workspace ("on", or a list of names), under `CONTEXT_ORG_CORE`. Turned
 * off again, nobody is asked this way and what was kept waits unread; resolving its thread still clears it.
 */

import { orgCoreOn } from "../seats/orgCore.js";
import { isRole, roleAskKey, roleThreadOf, roleWho } from "./commentRoleKeys.js";
import { obligationId, obligations } from "./obligations.js";
import { TEX } from "./texInbox.js";
import { chart, chartKept, deliveryOf, namesOf, seatOf } from "./positionMail.js";
import { orgIsOn } from "./orgChart.js";

const MAX_HOPS = 16;
const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/** Whether comments may ask positions in the workspace named `slug`. */
export const commentRolesOn = (env, slug) => orgCoreOn(env, slug) && orgCoreOn({ CONTEXT_ORG_CORE: env?.CONTEXT_COMMENT_ROLES }, slug);

/** `seat` and the positions above it, nearest first. */
function chainOf(seats, seat) {
  const chain = [];
  for (let at = seat; at && chain.length <= MAX_HOPS && !chain.includes(at); at = at.parent ? seatOf(seats, at.parent) : null) chain.push(at);
  return chain;
}

/**
 * @param {any} sql
 * @param {{enabled: () => boolean, routing: () => ({hold: string[]} | false), userOf: (handle: string) => string | null, now?: () => number}} deps
 *   `userOf`: the account a comment's `@handle` author is, as this object was told.
 */
export function commentRoles(sql, { enabled, routing, userOf, now = Date.now }) {
  const owed = obligations(sql);

  /** Who works `seat` now: `{bot, person, power, forWhom}`; `person` an account id. */
  function workersOf(current, seat) {
    if (seat.actor && seat.kind === "bot") return { bot: seat.actor, person: null, power: null, forWhom: null };
    const route = routing();
    const chain = chainOf(current.seats, seat);
    // Held back on the older route (`CONTEXT_ORG_CORE_HOLD`): its own holder only, as role mail there.
    const routed = route !== false && !chain.some((each) => namesOf(each).some((name) => route.hold.includes(name)));
    const delivery = routed ? deliveryOf(current, seat.id, now(), route) : null;
    const held = seat.actor ? seat : routed ? chain.find((each) => each.actor) : null;
    const person = held?.kind === "human" ? held.actor : null;
    // Tex works its position's mail, not its comments: those ask the person, as before (`texInbox.js`).
    if (delivery === null || delivery.handler === TEX) return { bot: null, person, power: null, forWhom: null };
    return { bot: delivery.handler, person, power: delivery.power, forWhom: delivery.power === null ? null : delivery.owedBy };
  }

  /** The seats `{bot, userId}` works now, each with how. */
  function workedBy({ bot = null, userId = null }, read = chart) {
    if (!enabled() || (bot === null && userId === null)) return [];
    const current = read(sql);
    return current.seats
      .map((seat) => ({ seat, workers: workersOf(current, seat) }))
      .filter(({ workers }) => (bot !== null && workers.bot === bot) || (userId !== null && workers.person === userId));
  }

  /** An author key (`@ada`, `grok-bot`) as who it is in the chart. A handle nobody told this object of is nobody. */
  const selfOf = (who) => (who === null ? {} : who.startsWith("@") ? { userId: userOf(who) } : { bot: who });

  /** The position a tag names, as its item's holder (`role:pos-3`), or null for none here. */
  function whoOf(tag, read = chart) {
    if (!enabled() || !isRole(tag)) return null;
    const seat = seatOf(read(sql).seats, tag.slice("role:".length));
    return seat ? roleWho(seat.id) : null;
  }

  /** What `author` holds and works, as item holders: they are never told of their own comment. */
  function ownOf(author, read = chart) {
    const self = selfOf(author);
    const mine = workedBy(self, read);
    const holds = ({ seat }) => Boolean(seat.actor) && (seat.actor === self.bot || seat.actor === self.userId);
    return { holds: new Set(mine.filter(holds).map(({ seat }) => roleWho(seat.id))), works: new Set(mine.map(({ seat }) => roleWho(seat.id))) };
  }

  return {
    enabled,
    whoOf: (tag) => whoOf(tag),
    ownOf: (author) => ownOf(author),
    /** While Organization is off: the chart as it is kept, only to tell whether a comment answers what was asked before. Null while it is on. */
    whileOff: () => (orgIsOn(sql) ? null : { whoOf: (tag) => whoOf(tag, chartKept), ownOf: (author) => ownOf(author, chartKept) }),
    seatOf: (tag) => (enabled() && isRole(tag) ? (seatOf(chart(sql).seats, tag.slice("role:".length)) ?? null) : null),
    /**
     * The item holders a reader reads beside their own, by every name their positions have had: `{who → account}`,
     * the account being the person's an assistant reads it for, else null.
     */
    readsAs({ bot = null, userId = null }) {
      // Asked on every check-in: with nothing kept for any position, the chart is not read.
      if (all(sql.exec("SELECT 1 FROM ws_comment_pings WHERE who >= 'role:' AND who < 'role;' LIMIT 1")).length === 0) return new Map();
      return new Map(workedBy({ bot, userId }).flatMap(({ seat, workers }) => namesOf(seat).map((name) => [roleWho(name), workers.bot === bot ? workers.forWhom : null])));
    },
    /** The bot to wake for a comment asking `who`, or null. */
    botFor(who) {
      const current = chart(sql);
      const seat = seatOf(current.seats, who.slice("role:".length));
      return seat ? workersOf(current, seat).bot : null;
    },
    /** `who` was asked in a thread at `at`: one open obligation, asked again by a newer comment. */
    asked(who, { noteId, thread, at, due = null }) {
      const position = who.slice("role:".length);
      return owed.open({ source: "comment", noteId, thread: roleAskKey(thread), position, owedBy: position, at, due });
    },
    /**
     * `self` replied in a thread: the receipt for each position they work that was asked there. Answers those positions'
     * item holders. `account`: the gateway vouches for the person. Without it a person is only what the comment's author
     * line says, which anyone who may edit the note can write, so the receipt says the note was answered and names nobody.
     */
    answered(self, { noteId, thread, at, account = false }) {
      const who = typeof self === "string" || self === null ? selfOf(self) : self;
      const cleared = [];
      for (const { seat, workers } of workedBy(who, chartKept)) {
        const id = obligationId("comment", noteId, roleAskKey(thread), seat.id);
        const row = owed.get(id);
        cleared.push(...namesOf(seat).map(roleWho));
        if (row === null || row.receipt !== null || row.opened_at > at) continue;
        const byBot = typeof who.bot === "string" && workers.bot === who.bot;
        if (byBot) owed.settle(id, { by: who.bot, kind: "reply", forWhom: workers.forWhom, power: workers.power, at });
        else owed.settle(id, account ? { by: who.userId, kind: "reply", at } : { by: "note", kind: "resolve", at });
      }
      return cleared;
    },
    /** A thread was resolved, by anyone: a receipt for every position asked there, flag or not. */
    resolved(noteId, thread, at) {
      owed.receipt({ source: "comment", noteId, thread: roleAskKey(thread), by: "note", kind: "resolve", at });
    },
    /** The threads of a note where a position still owes an answer. */
    openIn(noteId) {
      return all(sql.exec("SELECT DISTINCT thread FROM ws_obligations WHERE source = 'comment' AND note_id = ? AND thread >= 'role:' AND thread < 'role;' AND receipt IS NULL", noteId))
        .map((row) => roleThreadOf(row.thread))
        .filter((thread) => thread !== null);
    },
  };
}
