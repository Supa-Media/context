/**
 * Who a mail line reaches, and what waits for one bot (agent mail v2, changes 1 and 3, `projects/agent-mail-v2/doc.md`,
 * approved by Seyi 2026-12-05).
 *
 * - `ws.mail.readers {path, names}` → `{served, found, readers: [{name, kind, sees, lastCheck}]}`: for each name a line
 *   is about to go to, whether it can open the note and when it last checked in. A bot is judged by the person whose
 *   bot it is (its card's owner), since its connection reads with that person's grant; a person by their own
 *   clearance (`commentReach.js` `handleSees`). `sees` is null where this object cannot decide, and the sender is told
 *   so rather than told it reads. Judged as a read is: a note the asking reader may not see answers `found: false`.
 * - `ws.mail.waiting {bot}` → `{served, count, unread}`: what is owed an answer by that one bot, by its mail name, in
 *   notes the asking reader may see: its mail and routines (`botInbox.js` `counts`) and the comments that tag or
 *   mention it (`serveComments.js` `botCommentItems`). It records no check-in; only `ws.bots.check` does.
 *
 * Names, kinds and times only, never a line's words.
 */

import botFolders from "../../../../packages/shared/src/botFolders.cjs";
import areaBots from "../../../../packages/shared/src/areaBots.cjs";
import botPresence from "../../../../packages/shared/src/botPresence.cjs";
import { cardOnTex } from "../botRunner/onTex.js";
import { handleSees } from "./commentReach.js";
import { cardIsPrivate } from "./hookClearance.js";
import { botCommentItems } from "./serveComments.js";

const { cardMailName, cardOwner } = botFolders;
const { mailJoinName } = areaBots;
const { botRuntime, checkMinutes, presenceOf } = botPresence;

/** The most names one readers ask judges: a thread's people, or one named reader. */
export const MAX_READERS = 12;
const NAME = /^@?[a-z0-9][a-z0-9._-]{0,79}$/i;

/** One name a line goes to: a bot by its card, Tex, a person by `@handle`, or `unknown` (an app's own name). */
function readerOf(store, raw, path, now = Date.now()) {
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
  const card = store.areaRoutines?.bots?.cardOfMail?.(name) ?? null;
  const mail = card === null ? null : cardMailName(card);
  if (typeof mail !== "string" || mail === "") return { name, kind: "unknown", sees: null, lastCheck: null };
  const owner = cardOwner(card);
  const sees = typeof owner === "string" && owner !== "" && store.commentPings ? handleSees(store, store.commentPings, owner, path) : null;
  const lastCheck = lastCheckOf(mailJoinName(mail));
  // How it wakes and whether it is there (agent mail v2 change 7, `botPresence.cjs`): the send says when nothing will.
  const props = card.props ?? {};
  const minutes = checkMinutes(props);
  const presence = presenceOf({ props, checkedAt: lastCheck, now, minutes });
  // A run Context starts (its cloud or a computer) is woken by its mail, so it keeps no check-in to be late for either.
  const runtime = cardOnTex(card) ? "tex" : presence.managed === true ? "context" : botRuntime(props, props.reach);
  return {
    name,
    kind: "bot",
    sees: typeof sees === "boolean" ? sees : null,
    lastCheck,
    // This object hands it each message (`botRunner/deliver.js` `texFirst`), so it keeps no check-in to be late for.
    runtime,
    ...((runtime === "tex" || runtime === "context") && cardIsPrivate(store, card.path) ? { cardPrivate: true, ...(inItsOwnFolder(card.path, owner, mail) ? { ownFolder: true } : {}) } : {}),
    checksEvery: minutes,
    presence: presence.state,
    ...(typeof owner === "string" ? { owner } : {}),
  };
}

/** Whether a card is where its bot's own runs read it though it is private (`session.js` `ownFolderNames`), in a personal workspace. */
const inItsOwnFolder = (path, owner, mail) => path === `bots/${String(owner ?? "").replace(/^@/, "").toLowerCase()}/${mail}/about.md`;

/** `ws.mail.readers` for a note the asking reader may see (`note`, from `mailOps.js` `visibleNote`), or `found: false`. */
export function readersOf(store, note, names, now = Date.now()) {
  if (note === null) return { served: true, found: false };
  const asked = (Array.isArray(names) ? names : []).filter((name) => typeof name === "string" && NAME.test(name)).slice(0, MAX_READERS);
  return { served: true, found: true, readers: asked.map((name) => readerOf(store, name, note.row.path, now)) };
}

/** `ws.mail.waiting`: what one bot owes, in notes `sees` lets the asking reader read. */
export function waitingFor(store, rawBot, sees) {
  const bot = mailJoinName(String(rawBot ?? ""));
  if (bot === "" || store.areaRoutines?.inbox === undefined) return { served: false };
  const own = store.areaRoutines.inbox.counts(sees, bot).find((each) => each.bot === bot) ?? { count: 0, unread: 0 };
  let comments = 0;
  try {
    comments = botCommentItems(store, bot, sees).length;
  } catch {
    comments = 0;
  }
  return { served: true, count: own.count + comments, unread: own.unread + comments };
}
