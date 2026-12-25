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
 */

import { createPending, findPending } from "../tools/approvals.js";
import { recordChange } from "../activity/record.js";
import { actorMayUse, belongsTo } from "./access.js";
import { cardLabel } from "./card.js";
import { changeMeta, readMeta } from "./entries.js";

import { VAULT_PAY } from "../../../../packages/shared/src/texContract/asks.cjs";
import { TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

export { VAULT_PAY };
/** How long an ask waits. */
export const PAY_ASK_TTL_MS = 10 * 60 * 1000;
/** How long a yes lasts: long enough to finish one checkout, a timed-out cart rebuilt included. */
export const PAY_TTL_MS = 30 * 60 * 1000;
/** The fills one yes covers: a box refused and filled again, a page reset and filled again. */
export const FILLS_PER_YES = 3;

const SAY = "Nothing was filled and nobody was asked. Tell them, in these words: ";
const UNNAMED = `${SAY}"Nothing was paid. If you have a Context account, ask me again here. If not, someone here who has one can ask me."`;

/**
 * What a group chat's turn is told when it isn't its account's own (`taggerId`), or null when it may go on. Both
 * ids are the server's session's (`texContract/identity.cjs` `actorFor`), never the call's.
 */
function notOwnTurn(actor) {
  // The group client with no chat on its session is not a one-to-one chat either (`access.js` `workspaceOnly`).
  if (actor.groupChat !== true) return actor.clientId === TEXTS_GROUP_CLIENT_ID ? UNNAMED : null;
  const named = typeof actor.taggerId === "string" && actor.taggerId !== "";
  if (named && actor.taggerId === actor.userId) return null;
  if (named) return `${SAY}"Nothing was paid. Ask me again here and I'll pick it up."`;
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

function yesFor(meta, { clientId, userId, host, total, now }) {
  const pay = Array.isArray(meta?.pay) ? meta.pay : [];
  return (
    pay.find(
      (grant) =>
        grant?.id === clientId && grant?.host === host && grant?.total === total && Number(grant?.left) > 0 && belongsTo(grant, userId, meta) && Number(grant?.until) > now,
    ) ?? null
  );
}

/**
 * Whether the AI on `store.actor` may fill this card on `host` now:
 * `{allowed: true}`, having spent the person's yes, or `{allowed: false,
 * message}` saying what the person is being asked. `asks` is a texted turn's
 * ledger (`privacy/egress.js`): the ask joins it, raised unarmed, and is
 * armed only when the turn's answer texts it whole (`textedApprovals.js`).
 * `appOnly`: a texted turn whose card is saved in another workspace, so the
 * yes is given in the app and no text can give it; the message says so, and
 * where the question is.
 */
export async function payAllowed(store, { entryId, meta, host, total, asks = null, appOnly = false, now = Date.now() }) {
  const actor = store?.actor ?? {};
  const clientId = typeof actor.clientId === "string" && actor.clientId.length > 0 ? actor.clientId : null;
  if (clientId === null) return { allowed: false, message: "This connection can't be asked about, so Context will not fill a card for it." };
  if (store?.capabilities?.conditionalWrite === false) {
    return { allowed: false, message: "This workspace's storage can't make sure a yes is used only once, so a card can't be filled from it." };
  }
  const notOwn = notOwnTurn(actor);
  if (notOwn !== null) return { allowed: false, message: notOwn };
  const userId = actor.userId;
  if (typeof total !== "string" || payTotal(total) !== total) return { allowed: false, message: "Pass total: the checkout's total as the page shows it, like $131.50." };
  if (yesFor(meta, { clientId, userId, host, total, now })) {
    // One fill spent before the card is typed, on condition nobody spent it
    // first: of two fills racing on a yes's last fill, only the one whose write lands goes.
    let left = 0;
    const spent = await changeMeta(store, store.encryptionKey, actor.workspaceId, entryId, (fresh) => {
      const mine = yesFor(fresh, { clientId, userId, host, total, now });
      if (!mine) return null;
      left = Number(mine.left) - 1;
      const rest = fresh.pay.filter((grant) => grant !== mine && Number(grant?.until) > now);
      return { ...fresh, pay: left > 0 ? [...rest, { ...mine, left }] : rest };
    });
    if (spent.meta != null) return { allowed: true, left };
  }
  const args = askArgs(entryId, clientId, host, total);
  const texted = Array.isArray(asks?.asked);
  let waiting = (await findPending(store, { name: "vault_list", args, userId, now }))?.record ?? null;
  if (!waiting) {
    const client = texted ? "Tex" : typeof actor.client === "string" && actor.client ? actor.client.slice(0, 80) : "An AI";
    const raised = await createPending(store, {
      name: "vault_list",
      args,
      actor,
      tier: "private",
      scopes: [],
      widening: { summary: `let ${client} pay ${total} with your ${cardLabel(meta)} on ${host}`, audience: "outside" },
      workspaceId: actor.workspaceId,
      texting: texted,
      armed: false,
      kind: VAULT_PAY,
      entryId,
      ttlMs: PAY_ASK_TTL_MS,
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
        "Nothing is paid and nothing is allowed yet. This card is saved in another workspace, so no text can approve it, a yes included. " +
        `Tell them that, what you are buying and the total, and where to approve it: ${where}. Ask them to text you once they have. ` +
        "Until this tool says the card is filled, never say you are paying. When they text back, fill the card again: that is how you find out whether they approved it. No answer in 10 minutes means no.",
    };
  }
  return {
    allowed: false,
    message: `${waitingFor}Tell them what you are buying and the total, and where to approve it: ${where}; then fill the card again. No answer in 10 minutes means no.`,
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
 * own grant could no longer use the card.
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
  // The AI's own reach, as it asked: a group chat's yes stays the workspace's card (`access.js`).
  const asker = { ...record.actor, userId, workspaceId, groups: store.actor?.userId === userId ? store.actor?.groups : [] };
  if (meta === null || meta.type !== "card" || !actorMayUse(meta, asker)) return { ok: false, text: "That card is gone, or no longer yours to use." };
  // One question gives one yes: its id is kept beside the yes, spent or not, until the question itself would have expired.
  const askId = typeof record.id === "string" ? record.id : null;
  let repeated = false;
  const changed = await changeMeta(store, keys, workspaceId, entryId, (fresh) => {
    const answered = (Array.isArray(fresh.payAsks) ? fresh.payAsks : []).filter((ask) => Number(ask?.until) > now);
    repeated = askId !== null && answered.some((ask) => ask.id === askId);
    if (repeated) return null;
    const rest = (Array.isArray(fresh.pay) ? fresh.pay : []).filter((grant) => Number(grant?.until) > now);
    return { ...fresh, pay: [...rest, { id: clientId, host, total, left: FILLS_PER_YES, until: now + PAY_TTL_MS, by: userId }].slice(-20), payAsks: askId === null ? answered : [...answered, { id: askId, until: Number(record.expires_at) || now + PAY_ASK_TTL_MS }], updatedAt: now };
  });
  if (repeated) return { ok: false, text: "That one was already answered." };
  if (changed.meta == null) return { ok: false, text: "That card changed just now. Try again." };
  await recordChange(store, "vault_pay_allowed", "private", [], { entry_id: entryId, client_id: clientId, host, total, team_visible: false }).catch(() => {});
  return { ok: true, text: `Allowed for this purchase, ${total} on ${host}.` };
}
