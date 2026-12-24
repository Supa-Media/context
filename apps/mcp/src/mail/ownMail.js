/**
 * Whether a mail thread is a person's own (SUPA-292): the one rule behind who may rename a thread by its id, and
 * where Agent Mail shows Close thread. A person's own mail is mail one of their names is in: their `@handle` (a
 * former one too), the name this connection signs as, or a position they hold. Closing one takes only the
 * right to edit its note (Seyi, 2026-12-22).
 *
 * Pure: who the person is comes in already resolved by the caller, never from a request.
 */

/** The positions a direct conversation is between (`…/direct/pos-1--pos-4.md` or the chat key `pos-1--pos-4`), or []. */
export function positionsOf(chat) {
  const match = typeof chat === "string" ? /(?:^|\/)(pos-[1-9]\d*)--(pos-[1-9]\d*)(?:\.md)?$/.exec(chat) : null;
  return match === null ? [] : [match[1], match[2]];
}

const bare = (name) => (typeof name === "string" ? name.trim().toLowerCase().replace(/^role:/, "") : "");

/**
 * @param {{chat: string, names: Iterable<string>}} thread  the note's path or chat key, and every sender and recipient
 * @param {Iterable<string>} mine  the person's names: `@handle`s, a signing name, `pos-N`s
 */
export function isOwnThread({ chat, names }, mine) {
  const own = new Set([...mine].map(bare).filter((name) => name !== "" && name !== "everyone"));
  return [...positionsOf(chat), ...names].some((name) => own.has(bare(name)));
}
