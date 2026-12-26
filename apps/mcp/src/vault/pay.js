/**
 * THE PAYMENT ASK: every time an AI fills a card at a checkout, the person
 * says yes to that card on that site.
 *
 * A payment cannot be taken back, so a card has no "Yes, from now on" (the
 * owner, 2026-10-21; `docs/decisions/texting-assistant/vault.md`, "A card
 * pays only on the person's yes, once a purchase"). It is otherwise the first-use
 * ask (`asks.js`): a pending approval in the entry's own workspace, raised for
 * the person whose AI asked. Tex asks by text (the owner chose "Ask by text,
 * every payment", 2026-10-21): the ask goes out in the gateway's own words,
 * naming the card and the site the browser is on, and only a plain yes to it
 * answers (`agent/textedPay.js`). Any other AI's ask waits in the Context
 * app. Nothing is replayed when the person answers: their yes is written into
 * the card's sealed meta as one purchase for this AI on this site, for that
 * total, within thirty minutes, and the AI, told to fill again, finds it there.
 *
 * One yes is one purchase, not one fill (the owner's review, 2026-10-26: a
 * Vamoose bus booking asked for the same 👍 three times, once because the
 * expiry menu refused the fill and once because the checkout timed out and was
 * rebuilt). A purchase may take a few fills; each spends one of the yes's
 * `FILLS_PER_YES`, and a different total, card, site or AI asks again.
 *
 * A yes belongs to the payment that first fills with it: a turn's, or a background job's, by the id Tex's code sends
 * with its browser (`vault/agent/browserTyper.js`). It is kept until its thirty minutes end, its last fill spent
 * included, and while it is, no other payment fills or asks about the same card, site and total. Nobody can tell a
 * payment that failed from one that is slow, so the person is told to check with the shop.
 * A different total there is asked about as ever, and for thirty minutes after a yes was used the question says to
 * check with the shop too (`payUsed.js`).
 */

import { addToSummary, createPending, findPending } from "../tools/approvals.js";
import { recordChange } from "../activity/record.js";
import { actorMayUse, belongsTo } from "./access.js";
import { cardLabel } from "./card.js";
import { changeMeta, readMeta } from "./entries.js";
import { CHECK_SHOP, PAY_TRACE_MS, REFUSED_YES, askedInChat, countAnswer, isGroupTurn, namedOwn, needsFlag, payFlagOn, sameAsk } from "./groupPay.js";
import { USED_LATELY, usedLately, withUse } from "./payUsed.js";

import { VAULT_PAY } from "../../../../packages/shared/src/texContract/asks.cjs";

export { VAULT_PAY };
/** How long an ask waits. */
export const PAY_ASK_TTL_MS = 10 * 60 * 1000;
/** How long a yes lasts: long enough to finish one checkout, a timed-out cart rebuilt included. */
export const PAY_TTL_MS = 30 * 60 * 1000;
/** The fills one yes covers: a box refused and filled again, a page reset and filled again. */
export const FILLS_PER_YES = 3;

/** A refused fill. An earlier fill on the same yes may have paid already, so no line here says that nothing was paid. */
const SAY = "This call filled nothing and nobody was asked. Tell them, in these words: ";
const NOT_NOW = `I can't use a card for this right now. ${CHECK_SHOP}`;
/** Said when a yes for the same card, site and total was already used. */
const USED = `${SAY}"I've already used your yes for this payment, so I can't use the card for it again yet. ${CHECK_SHOP}"`;
const UNNAMED = `${SAY}"${NOT_NOW} Otherwise, ask me again here if you have a Context account, or someone here who has one can ask me."`;

/**
 * What a group chat's turn is told when it isn't its account's own (`taggerId`), or null when it may go on. Both
 * ids are the server's session's (`texContract/identity.cjs` `actorFor`), never the call's.
 */
function notOwnTurn(actor) {
  // Its own client with no chat on its session is a group's turn too (`isGroupTurn`).
  if (!isGroupTurn(actor)) return null;
  if (namedOwn(actor)) return null;
  const named = typeof actor.taggerId === "string" && actor.taggerId !== "";
  if (named) return `${SAY}"${NOT_NOW} Otherwise, ask me again here and I'll pick it up."`;
  return UNNAMED;
}

/**
 * The checkout's total as the page shows it, in one spelling: "$131.50",
 * "131.50 USD", "£ 1,204". Null for anything that isn't a single amount.
 */
export function payTotal(value) {
  const said = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  const found = /^([$€£¥]|[A-Z]{1,3}\$)?\s?(\d{1,3}(?:,\d{3})*|\d+)(?:\.(\d{1,2}))?(?:\s?([A-Z]{3}))?$/.exec(said);
  if (said.length > 24 || !found || (!found[1] && !found[4])) return null;
  const cents = (found[3] ?? "").padEnd(2, "0");
  return `${found[1] ?? ""}${found[2].replace(/,/g, "")}.${cents}${found[4] ? ` ${found[4]}` : ""}`;
}

function askArgs(entryId, clientId, host, total) {
  return { vault_pay: { entry: entryId, client: clientId, host, total } };
}

/** A yes some payment has filled with. */
const isUsed = (grant) => typeof grant?.payment === "string";

/**
 * The yes this turn may spend: this person's, for this AI, site and total, and given in this chat (null outside a
 * group). `used`: one was already used, by another payment or to its last fill, so none may be spent or asked for. A
 * used one is looked for first, whatever other yes there is.
 */
function yesFor(meta, { clientId, userId, host, total, chat, payment, now }) {
  const theirs = (Array.isArray(meta?.pay) ? meta.pay : []).filter(
    (grant) => grant?.id === clientId && grant?.host === host && grant?.total === total && (grant?.chat ?? null) === chat && belongsTo(grant, userId, meta) && Number(grant?.until) > now,
  );
  const used = theirs.filter(isUsed);
  if (used.some((grant) => grant.payment !== payment || !(Number(grant.left) > 0))) return { used: true, grant: null };
  return { used: false, grant: used[0] ?? theirs.find((grant) => Number(grant.left) > 0) ?? null };
}

/**
 * Whether the AI on `store.actor` may fill this card on `host` now:
 * `{allowed: true}`, having spent the person's yes, or `{allowed: false,
 * message}` saying what the person is being asked. `asks` is a texted turn's
 * ledger (`privacy/egress.js`): the ask joins it, raised unarmed, and is
 * armed only when the turn's answer texts it whole (`textedApprovals.js`).
 * `appOnly`: a texted turn whose card is saved in another workspace, so the
 * yes is given in the app and no text can give it; the message says so, and
 * where the question is. `payment` is the id of the payment this fill is part of, or null when the caller names none.
 */
export async function payAllowed(store, { entryId, meta, host, total, asks = null, appOnly = false, payment = null, now = Date.now() }) {
  const actor = store?.actor ?? {};
  const clientId = typeof actor.clientId === "string" && actor.clientId.length > 0 ? actor.clientId : null;
  if (clientId === null) return { allowed: false, message: "This connection can't be asked about, so Context will not fill a card for it." };
  if (store?.capabilities?.conditionalWrite === false) {
    return { allowed: false, message: "This workspace's storage can't make sure a yes is used only once, so a card can't be filled from it." };
  }
  const notOwn = notOwnTurn(actor);
  if (notOwn !== null) return { allowed: false, message: notOwn };
  const userId = actor.userId;
  const askedIn = askedInChat(meta, actor);
  const chat = askedIn?.chat ?? null;
  const texted = Array.isArray(asks?.asked);
  if (askedIn !== null && needsFlag(meta, actor, texted) && !payFlagOn(actor)) {
    return { allowed: false, message: `${SAY}"I can't use that card in a group chat yet. ${CHECK_SHOP}"` };
  }
  if (typeof total !== "string" || payTotal(total) !== total) return { allowed: false, message: "Pass total: the checkout's total as the page shows it, like $131.50." };
  const which = { clientId, userId, host, total, chat, payment, now };
  const yes = yesFor(meta, which);
  if (yes.used) return { allowed: false, message: USED };
  if (yes.grant) {
    // One fill spent before the card is typed, on condition nobody spent it
    // first: of two fills racing on a yes's last fill, only the one whose write lands goes.
    let left = 0;
    let used = false;
    const spent = await changeMeta(store, store.encryptionKey, actor.workspaceId, entryId, (fresh) => {
      const found = yesFor(fresh, which);
      used = found.used;
      const mine = found.grant;
      if (!mine) return null;
      left = Number(mine.left) - 1;
      const rest = fresh.pay.filter((grant) => grant !== mine && Number(grant?.until) > now);
      // One a payment has filled with is kept to its end; one no payment named is gone with its last fill.
      const payUsed = withUse(fresh, which);
      if (payment !== null) return { ...fresh, payUsed, pay: [...rest, { ...mine, left, payment }] };
      return { ...fresh, payUsed, pay: left > 0 ? [...rest, { ...mine, left }] : rest };
    });
    if (spent.meta != null) return { allowed: true, left };
    if (used) return { allowed: false, message: USED };
  }
  const args = askArgs(entryId, clientId, host, total);
  // Read afresh: a yes may have been used since this call read the card.
  const warned = usedLately((await readMeta(store, store.encryptionKey, actor.workspaceId, entryId)) ?? meta, which);
  const found = await findPending(store, { name: "vault_list", args, userId, match: (record) => sameAsk(record, askedIn), now });
  // One raised before that yes was used gains the words. If it was answered or changed meanwhile, a new one is raised.
  let waiting = found !== null && warned && !found.record.summary.endsWith(USED_LATELY) ? await addToSummary(store, found, USED_LATELY) : (found?.record ?? null);
  if (!waiting) {
    const client = texted ? "Tex" : typeof actor.client === "string" && actor.client ? actor.client.slice(0, 80) : "An AI";
    const raised = await createPending(store, {
      name: "vault_list",
      args,
      actor,
      tier: "private",
      scopes: [],
      widening: { summary: `let ${client} pay ${total} with your ${cardLabel(meta)} on ${host}${warned ? `. ${USED_LATELY}` : ""}`, audience: "outside" },
      workspaceId: actor.workspaceId,
      texting: texted,
      armed: false,
      kind: VAULT_PAY,
      entryId,
      ttlMs: PAY_ASK_TTL_MS,
      askedIn,
      now,
    });
    if (raised === null) return { allowed: false, message: "The person has too many things waiting for their OK. Ask them to clear some first." };
    waiting = raised;
  }
  if (texted) {
    // Asked again in a later turn, the same record is texted again (`armForText` arms it afresh).
    if (!asks.asked.some((asked) => asked.id === waiting.id)) asks.asked.push(waiting);
    return {
      allowed: false,
      message:
        `The person is being asked by text to allow paying ${total} with ${cardLabel(meta)} on ${host}; the gateway adds the question to your answer. ` +
        (warned ? "The question also tells them to check with the shop first, because a yes for this card there was used in the last 30 minutes. " : "") +
        "Tell them what you are buying, and stop here. When they say yes, you'll be told to fill the card again; that one yes covers this purchase, refills included, while the total stays the same.",
    };
  }
  const where = whereToAnswer(store);
  const waitingFor = `Waiting for the person to allow paying ${total} with ${cardLabel(meta)} on ${host}, in the Context app. `;
  if (appOnly) {
    return {
      allowed: false,
      inApp: true,
      message:
        waitingFor +
        "This call filled nothing, and this payment is not allowed yet. This card is saved in another workspace, so no text can approve it, a yes included. " +
        `Tell them that, what you are buying and the total, and where to approve it: ${where}. Ask them to text you once they have. If you filled a card for this purchase before, also tell them, in these words: "${CHECK_SHOP}" ` +
        "Until this tool says the card is filled, never say you are paying. When they text back, fill the card again: that is how you find out whether they approved it. No answer in 10 minutes means no.",
    };
  }
  return {
    allowed: false,
    message: `${waitingFor}Tell them what you are buying and the total, and where to approve it: ${where}; then fill the card again. No answer in 10 minutes means no.${warned ? ` Also tell them, in these words: "${USED_LATELY}"` : ""}`,
  };
}

/** Where the app shows a payment ask, on a phone and on a computer: Agent Mail of the workspace holding the card. */
function whereToAnswer(store) {
  const name = (Array.isArray(store?.contexts) ? store.contexts : []).find((entry) => entry?.current)?.name;
  return `Agent Mail${typeof name === "string" && name !== "" ? ` in ${name}` : ""}, under Needs you, where they press Go ahead or Not now`;
}

/**
 * The person's yes to one payment ask: one purchase with this card, for the
 * AI that asked, on the site it asked about, for the total it named, within
 * thirty minutes (`FILLS_PER_YES` fills). Run by `/approvals`
 * once it took the ask off the queue for this person. Refuses when the AI's
 * own grant could no longer use the card. A group chat's question carries who
 * asked and where (`groupPay.js`), and so does its yes.
 */
export async function grantPay(store, record, { userId, now = Date.now() }) {
  const keys = store?.encryptionKey;
  const workspaceId = store?.actor?.workspaceId;
  const clientId = record?.actor?.clientId;
  const entryId = record?.entry_id;
  const host = record?.args?.vault_pay?.host;
  const total = record?.args?.vault_pay?.total;
  if (!keys || typeof workspaceId !== "string" || typeof clientId !== "string" || typeof entryId !== "string" || typeof host !== "string" || typeof total !== "string") {
    return { ok: false, text: "That card could not be opened." };
  }
  const meta = await readMeta(store, keys, workspaceId, entryId);
  // The AI's own reach, as it asked: a group chat's yes reaches what the chat may use, for the person who asked (`access.js`).
  const group = isGroupTurn(record.actor);
  const chat = group ? record.actor.chat : null;
  const here = store.actor?.userId === userId && (!group || store.actor?.chat === chat);
  const asker = { ...record.actor, ...(group ? { groupChat: true } : {}), userId, workspaceId, groups: here ? store.actor?.groups : (record.actor.groups ?? []) };
  const texted = record.asked_by_text === true;
  const refuse = (reason, text) => (group ? (countAnswer(texted, reason), { ok: false, plain: true, text }) : { ok: false, text: "That card is gone, or no longer yours to use." });
  if (group && !namedOwn(asker)) return refuse("wrong_person", REFUSED_YES.closed);
  if (meta === null || meta.type !== "card" || !actorMayUse(meta, asker)) return refuse("card_taken_back", record.actor.chatCard === true ? REFUSED_YES.chatCard : REFUSED_YES.card);
  if (group && needsFlag(meta, asker, texted) && !payFlagOn(store.actor)) return refuse("off", REFUSED_YES.closed);
  // One question gives one yes: its id is kept beside the yes, spent or not, until the question itself would have expired.
  const askId = typeof record.id === "string" ? record.id : null;
  let repeated = false;
  const changed = await changeMeta(store, keys, workspaceId, entryId, (fresh) => {
    const answered = (Array.isArray(fresh.payAsks) ? fresh.payAsks : []).filter((ask) => Number(ask?.until) > now);
    repeated = askId !== null && answered.some((ask) => ask.id === askId);
    if (repeated) return null;
    const rest = (Array.isArray(fresh.pay) ? fresh.pay : []).filter((grant) => Number(grant?.until) > now);
    // The twenty newest, and every used one until its time is up, however many came after it.
    const unused = rest.filter((grant) => !isUsed(grant)).slice(-19);
    return { ...fresh, pay: [...rest.filter(isUsed), ...unused, { id: clientId, host, total, left: FILLS_PER_YES, until: now + PAY_TTL_MS, by: userId, ...(group ? { chat } : {}) }], payAsks: askId === null ? answered : [...answered, { id: askId, until: Math.max(Number(record.expires_at) || now + PAY_ASK_TTL_MS, group ? now + PAY_TRACE_MS : 0) }], updatedAt: now };
  });
  if (repeated) return { ok: false, text: "That one was already answered." };
  if (changed.meta == null) return { ok: false, text: "That card changed just now. Try again." };
  await recordChange(store, "vault_pay_allowed", "private", [], { entry_id: entryId, client_id: clientId, host, total, team_visible: false }).catch(() => {});
  if (group) countAnswer(texted);
  return { ok: true, text: `Allowed for this purchase, ${total} on ${host}.` };
}
