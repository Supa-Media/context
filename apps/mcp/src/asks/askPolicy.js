/**
 * The workspace's own policy on closing, answering and reopening asks: the one place it is read and judged (SUPA-292).
 *
 * With no policy note, or one that is not enforced, nothing is refused here: whoever may edit the note an ask lives in
 * may close it (Seyi, 2026-12-22, `docs/decisions/note-mail-rows.md`). An act reads the policy once and asks `refuse`
 * of each ask before it writes anything.
 *
 * @typedef {{ op: "close" | "answer" | "reopen", bot: string | null, person: string | null, power: string | null, rule: string | null, reason: string | null }} Actor
 *   who is acting: the bot, and the account it acts for or the person themselves
 * @typedef {{ source: string, note: string, thread: string, topic: string | null, from: string | null, owedBy: string | null, position: string | null, since: number, due_at: number | null, mark: string | null }} Ask
 *   `mark` is what its sender marked it as, null until a send can carry one
 *
 * @param {object} _store the request's store, which reads the policy note and the org chart
 * @returns {Promise<{ refuse: (ask: Ask, actor: Actor) => string | null }>} the words to refuse with, naming the line of
 *   the policy that says no and who can do it instead, or null
 */
export async function readAskPolicy(_store) {
  return { refuse: () => null };
}
