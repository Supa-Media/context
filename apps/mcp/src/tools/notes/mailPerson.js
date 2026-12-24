/**
 * Mail sent by a person, as against a bot (SUPA-292): which connections speak for a person, the name the Context app
 * signs with, and which threads a person may rename.
 *
 * Everything here is decided from the session the gateway resolved, never from the request.
 */

import { MACHINE_RUN_CLIENT_ID } from "../machineRun.js";
import { isTexOwnClient } from "../../../../../packages/shared/src/texContract/texClients.cjs";
import mail from "../../../../../packages/shared/src/mail.cjs";
import { isOwnThread } from "../../mail/ownMail.js";
import { activityHintOf, withActivityHint } from "../../live/activityHint.js";
import { speakerOf, speakersOf } from "./botCards.js";

const SENT_LINE = Symbol("sent line");

/** The Context app's own client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`). */
export const CONSOLE_CLIENT_ID = "context_console";

/** Whether this connection is a person's own: no bound bot, helper, job, machine run or Tex. */
export function isPersonConnection(store, { bots, helper }) {
  if (helper || bots.length > 0 || store.mailTurn?.job || store.mailTurn?.role) return false;
  const client = store.actor?.clientId;
  if (client === MACHINE_RUN_CLIENT_ID || isTexOwnClient(client)) return false;
  return typeof store.actor?.userId === "string" && store.actor.userId !== "";
}

/** The `@handle` a line written in the Context app is signed with, or null for any other connection. */
export function appSigner(store, who) {
  if (store.actor?.clientId !== CONSOLE_CLIENT_ID || !isPersonConnection(store, who)) return null;
  const handle = speakerOf(store).toLowerCase();
  return /^@[a-z0-9][a-z0-9._-]{0,63}$/.test(handle) ? handle : null;
}

/** The positions this connection's person holds in the org chart (`positionConversations.js` `acts`), or []. */
export async function positionsHeld(store) {
  if (typeof store.objectBots?.position !== "function") return [];
  const acts = await store.objectBots.position("acts", { by: store.actor.userId, human: true }).catch(() => null);
  if (acts?.ok === true) return [acts.position];
  return acts?.error === "which" && Array.isArray(acts.positions) ? acts.positions : [];
}

/**
 * Why a person may not rename the thread opened at `root`, or null when it is their own mail. The chart is
 * asked only when their names alone do not settle it.
 */
export async function personThreadRefusal(store, { path, events, root, from }) {
  const lines = events.filter((event) => event.kind === "mail" && (event.at === root || event.replyTo === root));
  const names = lines.flatMap((event) => [event.from, event.to, ...(Array.isArray(event.also) ? event.also : [])]);
  const mine = [from, ...speakersOf(store)];
  if (isOwnThread({ chat: path, names }, mine) || isOwnThread({ chat: path, names }, await positionsHeld(store))) return null;
  return `refused: this thread is not yours to rename. You can do that for mail you or a position you hold is in`;
}

/**
 * `result`, carrying where the line the app just sent landed, `{ path, at, thread }`, for the page's own route
 * (`live/mailActRoute.js`), which opens that thread. It rides beside the answer's text and never in it. `text` gives the
 * note as saved, and is read only for the app: a long note is not parsed again for anybody else's send.
 */
export function withSentLine(result, store, { path, at, text }) {
  if (store.actor?.clientId !== CONSOLE_CLIENT_ID && store[SENT_LINE] !== true) return result;
  const line = mail.parseMail(text()).events.findLast((event) => event.kind === "mail" && event.at === at);
  return withActivityHint({ ...result }, { ...activityHintOf(result), sent: { path, at, thread: line?.thread ?? null } });
}

/** `store`, for a caller other than the app that needs to know where its line landed (`asks/closeAsks.js`). */
export const wantsSentLine = (store) => Object.assign(Object.create(store), { [SENT_LINE]: true });

/** Where the line landed, or null. */
export const sentLineOf = (result) => activityHintOf(result)?.sent ?? null;
