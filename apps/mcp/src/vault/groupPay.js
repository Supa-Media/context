/**
 * WHO A GROUP CHAT'S PAYMENT QUESTION BELONGS TO.
 *
 * Everyone in a group chat steers the same Tex, so a payment there is the
 * asker's own yes, in that chat, for every kind of card (SUPA-390;
 * `docs/decisions/texting-assistant/vault.md`, "In a group chat, only the
 * asker's own yes pays"). The question keeps who asked and where, both from
 * the server's grant (`identity.cjs` `actorFor`) and never from the call, and
 * the yes it makes keeps the same. They are checked before the question is
 * taken, when the yes is written, and at every fill.
 *
 * Somebody else's answer leaves the question open. It closes when its ten
 * minutes end, when the asker answers it, or when Tex asks that chat
 * something else.
 */

import { TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";
import { flagOn } from "../flags.js";
import { listAllKeysWithLegacy } from "../notes/storage.js";
import { deleteWithLegacyFallback, getWithLegacyFallback } from "../storageLayout.js";
import { ASKED_PREFIX } from "../tools/approvalKeys.js";
import { armedInChat, isGroupPayAsk } from "../tools/approvals.js";
import { actorMayUse, chatShareTo } from "./access.js";
import { readMeta } from "./entries.js";

/** How long after it was asked a payment question is still told apart from none: as long as its yes would last. */
export const PAY_TRACE_MS = 30 * 60 * 1000;

/** Said with every refusal: an earlier fill of the same purchase may have paid, so none says that nothing was paid. */
export const CHECK_SHOP = "If a payment had already started, check with the shop before paying again.";

/** What the asker reads when their yes is refused (texts approved by Design, 2026-12-25). */
export const REFUSED_YES = {
  chatCard: `That card isn't shared with this chat any more. ${CHECK_SHOP}`,
  card: `That card is gone or no longer yours to use. ${CHECK_SHOP}`,
  closed: `That payment question has closed. ${CHECK_SHOP} Otherwise, ask me again when you're ready to pay.`,
};

const filled = (value) => typeof value === "string" && value !== "";

/** A group chat's turn, or what one asked: by its chat, or by its client when an older grant names no chat. */
export function isGroupTurn(actor) {
  return actor?.groupChat === true || filled(actor?.chat) || actor?.clientId === TEXTS_GROUP_CLIENT_ID;
}

/** Whether the server names both the chat and the person, and the account acting is that person's own. */
export function namedOwn(actor) {
  return filled(actor?.chat) && filled(actor?.taggerId) && actor.taggerId === actor.userId;
}

/** What a question keeps of who asked it, or null outside a group chat. `chatCard`: the chat was given the card itself. */
export function askedInChat(meta, actor) {
  if (!isGroupTurn(actor)) return null;
  const chatCard = (Array.isArray(meta?.shares) ? meta.shares : []).some((share) => share?.to === chatShareTo(actor.chat));
  return { chat: actor.chat, taggerId: actor.taggerId, groups: Array.isArray(actor.groups) ? actor.groups : [], ...(chatCard ? { chatCard: true } : {}) };
}

/** Whether a waiting question is this chat's and this person's; outside a group chat, whether it is no chat's. */
export function sameAsk(record, askedIn) {
  if (askedIn === null) return !isGroupPayAsk(record);
  return record.actor?.chat === askedIn.chat && record.actor?.taggerId === askedIn.taggerId;
}

/**
 * Whether this card pays in a group chat only behind the flag: a yes to it was always refused before SUPA-390, because
 * the question kept neither the chat nor the asker, nor, for a question in the app, the chat's groups.
 */
export function needsFlag(meta, actor, texted) {
  return !actorMayUse(meta, { clientId: TEXTS_GROUP_CLIENT_ID, userId: actor.userId, groups: texted ? actor.groups : [] });
}

export const payFlagOn = (actor) => flagOn(actor, "tex.group-chat-cards");

/** A count of answers, and why one was refused: never whose, nor the card, shop or total. */
export function countAnswer(texted, reason = null) {
  console.log(JSON.stringify({ event: "group_pay_answer", via: texted ? "chat" : "app", outcome: reason === null ? "accepted" : "refused", ...(reason === null ? {} : { reason }) }));
}

/** Why this texted turn may not answer (or arm) the question, or null when it is the asker's own, in its chat. */
export function notTheAsker(record, session) {
  const { chat, taggerId, userId } = record.actor ?? {};
  // Asked before questions kept who and where: nobody's to answer, and gone within ten minutes.
  if (!namedOwn({ chat, taggerId, userId })) return { status: "not_found" };
  if (session?.texTaggerId === taggerId && session.actorUserId === userId && session.texChatId === chat) return null;
  countAnswer(true, "wrong_person");
  return { status: "not_asker", reason: filled(session?.texTaggerId) ? "other" : "unnamed" };
}

/** Whether an answer in the app is from the account that asked. */
export function answersInApp(record, userId) {
  return namedOwn(record.actor) && record.actor.taggerId === userId;
}

/*
  THE LAST PAYMENT QUESTION EACH PERSON WAS ASKED IN A CHAT, by text. The question itself is gone once it closes, and
  the asker's next yes must still be told apart: one that was accepted (say nothing), one that closed (say so), or
  none (their yes is about something else). It is never what allows a payment.
*/

const traceKey = (chat, userId) => `${ASKED_PREFIX}${chat}/${encodeURIComponent(userId)}.json`;

async function readTrace(store, key) {
  const object = await getWithLegacyFallback(store, key);
  if (!object) return null;
  try {
    const trace = JSON.parse(await object.text());
    return trace && typeof trace === "object" && Number.isFinite(trace.at) ? trace : null;
  } catch {
    return null;
  }
}

const current = (trace, now) => trace !== null && now - trace.at < PAY_TRACE_MS;

/** These questions went out in their chat. */
export async function noteArmed(store, records, { shown, now }) {
  for (const record of records) { // speed: in order, two questions to one person share a key and the last written is kept
    await store.put(traceKey(record.actor.chat, record.actor.userId), JSON.stringify({ id: record.id, entry: record.entry_id, at: now, ...(filled(shown) ? { shown } : {}) }));
  }
}

async function changeTrace(store, record, change) {
  const key = traceKey(record.actor.chat, record.actor.userId);
  const trace = await readTrace(store, key);
  if (trace?.id === record.id) await store.put(key, JSON.stringify({ ...trace, ...change }));
}

/** A yes is being taken. Written first, so a yes cut short is never later said to have paid nothing. */
export const noteAnswering = (store, record) => changeTrace(store, record, { answering: true });

/** That yes was refused, so it paid nothing. */
export const noteRefused = (store, record) => changeTrace(store, record, { answering: false }).catch(() => {});

/** Tex asked this chat something else: a bare yes said there now answers that. */
export async function noteMovedOn(store, { chat, keep, now }) {
  const keys = await listAllKeysWithLegacy(store, `${ASKED_PREFIX}${chat}/`);
  await Promise.all(
    keys.map(async ({ key }) => {
      const trace = await readTrace(store, key);
      if (!current(trace, now)) await deleteWithLegacyFallback(store, key).catch(() => {});
      else if (trace.moved !== true && !keep.includes(trace.id)) await store.put(key, JSON.stringify({ ...trace, moved: true }));
    }),
  );
}

/** `pay_state` (`texContract/asks.cjs`): how this chat's payment questions stand for the person whose turn it is. */
export async function payState(store, session, { chat, now }) {
  const userId = session.actorUserId;
  const own = filled(session.texTaggerId) && session.texTaggerId === userId;
  const [armed, trace] = await Promise.all([armedInChat(store, { chat, now }), own ? readTrace(store, traceKey(chat, userId)) : null]);
  const open = armed.filter(({ record }) => isGroupPayAsk(record) && namedOwn(record.actor));
  const mine = open.some(({ record }) => own && record.actor.taggerId === userId);
  const other = open.some(({ record }) => !own || record.actor.taggerId !== userId);
  let state = mine ? "open" : null;
  if (!mine && current(trace, now)) {
    const meta = await readMeta(store, store.encryptionKey, store.actor?.workspaceId, trace.entry);
    const accepted = (Array.isArray(meta?.payAsks) ? meta.payAsks : []).some((ask) => ask?.id === trace.id);
    state = accepted ? "accepted" : trace.answering === true ? "unclear" : "closed";
  }
  if (state === null && other) countAnswer(true, "wrong_person");
  if (state === "closed" && trace.moved !== true) countAnswer(true, "too_late");
  return {
    own: state,
    other,
    ...(state !== null && current(trace, now) ? { moved: trace.moved === true, ...(filled(trace.shown) ? { shown: trace.shown } : {}) } : {}),
  };
}
