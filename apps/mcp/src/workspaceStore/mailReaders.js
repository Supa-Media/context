/**
 * Who a mail line reaches, and what waits for one bot (agent mail v2, changes 1 and 3, `projects/agent-mail-v2/doc.md`,
 * approved by Seyi 2026-12-05).
 *
 * - `ws.mail.readers {path, names}` → `{served, found, readers: [{name, kind, sees, lastCheck}]}`: for each name a line
 *   is about to go to, whether it can open the note and when it last checked in. A bot is judged by the person whose
 *   bot it is (its card's owner), since its connection reads with that person's grant; a person by their own
 *   clearance (`commentReach.js` `handleSees`). `sees` is null where this object cannot decide, and the sender is told
 *   so rather than told it reads. Judged as a read is: a note the asking reader may not see answers `found: false`,
 *   and a bot whose **card** that reader may not open is answered as `unknown`: no owner, no
 *   check-in, and nothing of how it runs.
 * - `ws.mail.waiting {bot}` → `{served, count, unread}`: what is owed an answer by that one bot, by its mail name, in
 *   notes the asking reader may see: its mail and routines (`botInbox.js` `counts`) and the comments that tag or
 *   mention it (`serveComments.js` `botCommentItems`). It records no check-in; only `ws.bots.check` does.
 *
 * Names, kinds and times only, never a line's words.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";
import { handleSees } from "./commentReach.js";
import { botCommentItems } from "./serveComments.js";

const { cardMailName, cardOwner } = botFolders;
const { mailJoinName } = areaBots;
const { botRuntime, checkMinutes, presenceOf } = botPresence;

/** The most names one readers ask judges: a thread's people, or one named reader. */
export const MAX_READERS = 12;
const NAME = /^@?[a-z0-9][a-z0-9._-]{0,79}$/i;

/** One name a line goes to: a bot by its card, Tex, a person by `@handle`, or `unknown` (an app's own name). */
function readerOf(store, raw, path, mayOpen, now = Date.now()) {
  const name = String(raw).trim().toLowerCase();
  const inbox = store.areaRoutines?.inbox ?? null;
  const lastCheckOf = (mail) => {
    try {
      return inbox?.lastCheck?.(mail) ?? null;
    } catch {
      return null;
    }
  };
  if (name === "tex") return { name, kind: "tex", sees: true, lastCheck: null };
  if (name.startsWith("@")) {
    const sees = store.commentPings ? handleSees(store, store.commentPings, name, path) : null;
    return { name, kind: "person", sees: typeof sees === "boolean" ? sees : null, lastCheck: null };
  }
  /*
    The object reads every bot card with no privacy filter, deliberately: it reads them to tell bots of new mail, and
    `botDirectory.js` states the invariant that makes that safe -- "nothing read here is handed to a reader". This
    answer is handed to a reader, so a card is read here only where that reader may open the card's own note. A card
    with no path of its own is not named either: this is the one place what a card says leaves the object.
  */
  const found = store.areaRoutines?.bots?.cardOfMail?.(name) ?? null;
  const card = found !== null && typeof found.path === "string" && mayOpen(found.path) === true ? found : null;
  const mail = card === null ? null : cardMailName(card);
  if (typeof mail !== "string" || mail === "") return { name, kind: "unknown", sees: null, lastCheck: null };
  const owner = cardOwner(card);
  const sees = typeof owner === "string" && owner !== "" && store.commentPings ? handleSees(store, store.commentPings, owner, path) : null;
  const lastCheck = lastCheckOf(mailJoinName(mail));
  // How it wakes and whether it is there (agent mail v2 change 7, `botPresence.cjs`): the send says when nothing will.
  const props = card.props ?? {};
  const minutes = checkMinutes(props);
  const presence = presenceOf({ props, checkedAt: lastCheck, now, minutes });
  return {
    name,
    kind: "bot",
    sees: typeof sees === "boolean" ? sees : null,
    lastCheck,
    runtime: botRuntime(props, props.reach),
    checksEvery: minutes,
    presence: presence.state,
    ...(typeof owner === "string" ? { owner } : {}),
  };
}

/** `ws.mail.readers` for a note the asking reader may see (`note`, from `mailOps.js` `visibleNote`), or `found: false`. */
export function readersOf(store, note, names, sees, now = Date.now()) {
  if (note === null) return { served: true, found: false };
  // That reader's own clearance. A call without one names no bot's card, rather than every one of them.
  const mayOpen = typeof sees === "function" ? sees : () => false;
  const asked = (Array.isArray(names) ? names : []).filter((name) => typeof name === "string" && NAME.test(name)).slice(0, MAX_READERS);
  return { served: true, found: true, readers: asked.map((name) => readerOf(store, name, note.row.path, mayOpen, now)) };
}

/** `ws.mail.waiting`: what one bot owes, in notes `sees` lets the asking reader read. */
export function waitingFor(store, rawBot, sees) {
  const bot = mailJoinName(String(rawBot ?? ""));
  if (bot === "" || store.areaRoutines?.inbox === undefined) return { served: false };
  const own = store.areaRoutines.inbox.counts(sees).find((each) => each.bot === bot) ?? { count: 0, unread: 0 };
  let comments = 0;
  try {
    comments = botCommentItems(store, bot, sees).length;
  } catch {
    comments = 0;
  }
  return { served: true, count: own.count + comments, unread: own.unread + comments };
}
