/**
 * Position conversations (`inbox/mail/direct/pos-A--pos-B.md`, SUPA-234): which side of the conversation a sender is.
 *
 * A line there is addressed to a position (`to role:pos-9`), while its sender is signed by a mail name (`grok-bot`)
 * or a person's `@handle` (`@seyi`). So a reader that compares the sender with who a thread waits on by name alone
 * never sees the holder of `role:pos-9` answer (`grok-bot` is not `role:pos-9`), and the thread stays "Waiting on
 * Grok Bot" after the bot replied (Seyi, 2026-12-23, thread t_iyr6 in `pos-1--pos-9`).
 *
 * A sender's side is read from the note itself: whoever writes to `role:pos-X` is the other side of the pair, and
 * when only one side is known that way and exactly one other name wrote in the note, that name is the other side.
 * Pure, CommonJS.
 */

"use strict";

/** `inbox/mail/direct/pos-A--pos-B.md`, the numbers sorted as `positionConversations.js` makes them. */
const CONVERSATION = /(?:^|.*[/])inbox[/]mail[/]direct[/](pos-[1-9]\d*)--(pos-[1-9]\d*)[.]md$/

/** The two positions of the conversation at `place` (its path, or its chat `pos-A--pos-B`), or null. */
function conversationPair(place) {
  if (typeof place !== "string") return null;
  const chat = /^(pos-[1-9]\d*)--(pos-[1-9]\d*)$/.exec(place);
  const match = chat ?? CONVERSATION.exec(place);
  if (match === null) return null;
  const [a, b] = [match[1], match[2]];
  if (a === b || Number(a.slice(4)) > Number(b.slice(4))) return null;
  return [a, b];
}

const otherOf = (pair, position) => (position === pair[0] ? pair[1] : pair[0]);

/**
 * Who is which side: `Map` of sender name to position id. A name that wrote to both sides, or to a position outside
 * the pair, is left out.
 */
function sidesOf(events, pair) {
  const sides = new Map();
  const unsure = new Set();
  const writers = new Set();
  for (const event of Array.isArray(events) ? events : []) {
    if (event?.kind !== "mail" || typeof event.from !== "string") continue;
    writers.add(event.from);
    const to = typeof event.to === "string" && event.to.startsWith("role:") ? event.to.slice(5) : null;
    if (to === null || !pair.includes(to)) continue;
    const side = otherOf(pair, to);
    if (sides.has(event.from) && sides.get(event.from) !== side) unsure.add(event.from);
    sides.set(event.from, side);
  }
  for (const name of unsure) sides.delete(name);
  // Exactly two names wrote, and one of them is placed: the other name is the other side.
  if (writers.size === 2 && sides.size === 1) {
    const [known, side] = [...sides][0];
    const other = [...writers].find((name) => name !== known);
    if (other !== undefined) sides.set(other, otherOf(pair, side));
  }
  return sides;
}

/**
 * The conversation's sides for `place`, or null when `place` is no position conversation.
 * `same(from, waitingOn)`: whether `from` is who `waitingOn` names, by name or as that position's side.
 * `sideOf(name)`: the `role:` address of the side `name` is, or null.
 * `otherSideOf(name)`: the `role:` address of the other side, or null.
 */
function conversationSides(events, place) {
  const pair = conversationPair(place);
  if (pair === null) return null;
  const sides = sidesOf(events, pair);
  // When only one side has written to the other, a name that never did (the bot answering for the first time) is the
  // other side: a conversation has two.
  const placed = new Set(sides.values());
  const unplacedSide = placed.size === 1 ? otherOf(pair, [...placed][0]) : null;
  const positionOf = (name) => {
    if (typeof name !== "string" || name === "" || name === "everyone") return null;
    if (name.startsWith("role:")) return pair.includes(name.slice(5)) ? name.slice(5) : null;
    if (sides.has(name)) return sides.get(name);
    return unplacedSide;
  };
  return {
    pair,
    sides,
    positionOf,
    same(from, waitingOn) {
      if (from === waitingOn) return true;
      const a = positionOf(from);
      const b = positionOf(waitingOn);
      return a !== null && a === b;
    },
    sideOf(name) {
      const position = positionOf(name);
      return position === null ? null : `role:${position}`;
    },
    otherSideOf(name) {
      const position = positionOf(name);
      return position === null ? null : `role:${otherOf(pair, position)}`;
    },
    /** The side a person's `@handle` (or the bare handle) is, from the note's own lines, or null. */
    personSide(raw) {
      if (typeof raw !== "string") return null;
      const handle = raw.trim().toLowerCase().replace(/^@/, "");
      if (handle === "") return null;
      for (const [name, position] of sides) if (name.startsWith("@") && name.slice(1).toLowerCase() === handle) return `role:${position}`;
      return null;
    },
  };
}

module.exports = { conversationPair, conversationSides };
