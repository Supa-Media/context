/**
 * An organization's seats as the caller of one action may use them (SUPA-542,
 * `docs/decisions/app-and-console/gateway-app-folders.md`): for an app that hands a piece of work to a seat's own
 * subagent, already bound to who is asking (`tools/notes/seatSubagent.js` has the rules, shared with `ask_lead`).
 *
 *  - `here`: the workspace, to put in a call another client is told to make.
 *  - `seat(slug, path)`: `{slug, title}` or `{error}`, with a title no wider seen than `path` is.
 *  - `runner(path)`: who is starting this, `{name, to}`.
 *  - `mayMail({folder, path})`: `{visibility}`, or `{error}` where the folder's mail is seen by more people than the notes are.
 *  - `identity(fields, found, version, etag, at)`: the one-time ticket and its hash, bound to the computer run that holds it (`seatRun.js`).
 *  - `answered(body, seat, run)`: in the text of a folder's mail, `{line, newer}`: the line the seat sent for `run`, and
 *    whether it answered in the same thread again since.
 */
import { answeredSince, inWorkspace, lineOf, mailTier, runnerOf, seatOf, senderOf } from "../tools/notes/seatSubagent.js";
import { checkIdentity } from "./seatRun.js";

/** `access` is `[store, scope, rules, overrides]`; `mailbox` the caller's own, when its call named one. */
export function seatsAs(access, { mailbox } = {}) {
  const [store] = access;
  return Object.freeze({
    here: inWorkspace(store),
    seat: (slug, path) => seatOf(access, slug, path),
    runner: (path) => runnerOf(store, path, mailbox),
    mayMail: (found) => mailTier(access, found),
    identity: (...asked) => checkIdentity(store, ...asked),
    answered(body, seat, run) {
      const line = lineOf(body, senderOf(seat), run);
      return { line, newer: line !== undefined && answeredSince(body, senderOf(seat), line) };
    },
  });
}
