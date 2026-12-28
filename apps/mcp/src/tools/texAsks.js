/**
 * `tex_asks`: the one action Tex lists, arms, disarms and settles its held asks with (`approvals.js`).
 *
 * Tex is becoming an MCP client of Context like any other (docs/decisions/texting-assistant/tex-service.md), so it
 * no longer reaches the approval records itself: it names an ask by id and the gateway does the rest, here, as the
 * person the session stands for. What a held step needs before it runs stays decided on this side:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - Every record is the session's own person's (`actorUserId`), in the store the session opened; an argument never
 *     names whose. Another person's or another workspace's ask is not found, the same answer as no ask at all.
 *   - A texted settle reaches only an ask armed for a texted yes in the chat it names: one that went out whole in a
 *     text (`armForText`). A step Tex just held and never showed the person is unarmed, so nothing here releases it.
 *   - A vault key's first use (`vault/asks.js`) is answered in the Context app and never armed or settled by text.
 *   - A group chat's grant never arms or settles in the 1:1, and one made for a chat only in that chat, the one
 *     Context holds for the grant (`session.texChatId`), whatever chat the call names; no grant settles or arms in every chat at once (`ownChatArg`).
 *     It also lists, reads, revises, withdraws and disarms by id only its own chat's armed asks (`actableEntries`), and
 *     disarms only its own chat (`disarm_chat`): an ask in any other chat answers as an unknown id.
 *   - Settling one is the grant the text came with: the 1:1 or group texting client, and no other
 *     (`settlesByText`). The Context app's own grant (`context_console`) reaches this action too — its chat with
 *     Tex lists, arms and revises asks here (`agent/appChatWorker.js`) — and its route for the app's own
 *     approvals refuses an ask raised by text (`http/approvals.js` `askedByText`), so a texted yes must not be
 *     answerable on it here either. Held before the record is looked up, so a refused client learns nothing
 *     about which asks exist.
 *   - The held call is replayed here, as the approving person (`replayAsAsked`), through every gate a client meets;
 *     a card's payment ask is granted here (`vault/pay.js` `grantPay`).
 *   - A group chat's payment question is its asker's alone (`vault/groupPay.js`): only their own turn there arms it,
 *     answers it or disarms it by id. `pay_state` says how it stands, and of anyone else's only that one is open.
 */

import {
  EVERY_CHAT,
  armForText,
  disarmChat,
  disarmRecords,
  disarmTexting,
  isGroupPayAsk,
  listPending,
  pendingById,
  replayAsAsked,
  reviseHeldEmail,
  settledApprovedIds,
  settlePending,
  withdrawPending,
} from "./approvals.js";
import { VAULT_PAY, grantPay } from "../vault/pay.js";
import { noteAnswering, noteArmed, noteMovedOn, noteRefused, notTheAsker, payState } from "../vault/groupPay.js";
import { VAULT_USE } from "../vault/asks.js";
import { toolError } from "./results.js";
import { PAY_STATE, TEX_ASKS_TOOL } from "../../../../packages/shared/src/texContract/asks.cjs";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

export { TEX_ASKS_TOOL };

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
const ids = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string" && id !== "") : []);
const chatArg = (args) => (args.every_chat === true ? EVERY_CHAT : typeof args.chat === "string" && args.chat !== "" ? args.chat : null);
/**
 * The chat a texted yes may be armed for or settle in. A group chat's grant never names the 1:1, and one made for a chat
 * names that chat only, the one Context holds for it (`session.texChatId`, as `grantChat.js` reads it), never another
 * the call names: otherwise one chat's grant could release, or arm for release, the sponsor's ask armed in their 1:1 or
 * in another chat. Every chat at once is never a
 * settle's or an arm's. `undefined` when the call names a chat this grant may not.
 */
function ownChatArg(args, session) {
  const named = chatArg(args);
  if (named === EVERY_CHAT) return undefined;
  if (session?.actorClientId !== TEXTS_GROUP_CLIENT_ID) return named;
  // A group grant never reaches the 1:1's asks (chat null). One made for a chat reaches that chat alone; an older group
  // grant made for no one chat (no `texGroup` on its row, `liveGrants.ts` `texChatIdOf`) still names the group it texts in.
  if (named === null) return undefined;
  const own = typeof session.texChatId === "string" && session.texChatId !== "" ? session.texChatId : null;
  return own === null || named === own ? named : undefined;
}
const nowArg = (args) => (Number.isFinite(args.now) ? args.now : Date.now());
/** What Tex is handed of a listed ask: the record and the version its disarm is conditional on, never the key. */
const entryOut = ({ etag, record }) => ({ id: record.id, etag: etag ?? null, record });

/**
 * Whether `session`'s grant settles a texted ask: the clients a text actually arrives on. Anything else is refused,
 * an unknown client included, because this releases a step nobody can take back (an email, a handle claim) with the
 * egress gate already approved (`replayAsAsked`).
 */
const TEXTED_SETTLE_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID]);
function settlesByText(session) {
  const clientId = session?.actorClientId;
  return typeof clientId === "string" && TEXTED_SETTLE_CLIENTS.has(clientId);
}

const isGroupGrant = (session) => session?.actorClientId === TEXTS_GROUP_CLIENT_ID;

/**
 * The live asks by id `ids` this grant may act on. A group chat's grant reaches only those armed in its own chat
 * (`session.texChatId`): the sponsor's 1:1 and every other chat's asks hold a held email's recipients and body, and
 * one group must not read, edit, drop or disarm another's. Any other is absent, the same answer as an unknown id.
 * Every other grant keeps its own person's asks.
 */
async function actableEntries(store, session, userId, ids, now) {
  if (!isGroupGrant(session)) return listPending(store, { userId, now, ids });
  const own = typeof session.texChatId === "string" && session.texChatId !== "" ? session.texChatId : null;
  return own === null ? [] : listPending(store, { userId, texting: true, chat: own, now, ids });
}

/** The one ask a by-id action names, as `actableEntries` allows it; null when this grant may not reach it. */
async function actableRecord(store, session, userId, id, now) {
  if (!isGroupGrant(session)) return pendingById(store, id, { userId, now });
  return (await actableEntries(store, session, userId, [id], now)).find(({ record }) => record.id === id)?.record ?? null;
}

/** This person's listed asks named by `asks` ([{id, etag}]), keyed again here: Tex never names a storage key. */
async function namedEntries(store, session, userId, asks, now) {
  const wanted = new Map((Array.isArray(asks) ? asks : []).filter((ask) => typeof ask?.id === "string").map((ask) => [ask.id, ask.etag ?? null]));
  if (wanted.size === 0) return [];
  const live = await actableEntries(store, session, userId, [...wanted.keys()], now);
  return live.filter(({ record }) => wanted.has(record.id)).map((entry) => ({ ...entry, etag: wanted.get(entry.record.id) ?? entry.etag }));
}

/**
 * The chat a texted **listing** is of. A group chat's grant is held to its own chat (`ownChatArg`), because the records
 * carry each held call's own arguments and the 1:1's hold a held email's recipients and body; every other grant keeps
 * what it had, `EVERY_CHAT` included, which is its own person's asks across their own chats.
 */
function listChatArg(args, session) {
  return session?.actorClientId === TEXTS_GROUP_CLIENT_ID ? ownChatArg(args, session) : chatArg(args);
}

/**
 * One `tex_asks` call: `{ action, ... }` as the person `session` stands for.
 * `replay(approver, record)` runs a released held call through the gateway's own dispatcher.
 */
export async function texAsks(args, store, session, { replay }) {
  const userId = typeof session?.actorUserId === "string" && session.actorUserId !== "" ? session.actorUserId : null;
  if (userId === null) return toolError("Sign in first.");
  const a = args && typeof args === "object" ? args : {};
  const now = nowArg(a);
  switch (a.action) {
    case "list": {
      // A group chat's grant always lists as a texted listing does, whatever `texting` says: the records carry each
      // held call's own arguments, so a held email's recipients and body are in them (`listChatArg`).
      const texting = a.texting === true || isGroupGrant(session);
      const chat = texting ? listChatArg(a, session) : null;
      if (texting && chat === undefined) return toolError("List the asks armed in this chat only: name the chat this grant texts in, then try again.");
      const live = await listPending(store, { userId, texting, ...(texting ? { chat } : {}), now, ids: Array.isArray(a.ids) ? ids(a.ids) : null });
      return ok({ asks: live.map(entryOut) });
    }
    case "pending": {
      const record = typeof a.id === "string" ? await actableRecord(store, session, userId, a.id, now) : null;
      return ok({ record });
    }
    case "settled_ids":
      return ok({ ids: [...(await settledApprovedIds(store, ids(a.ids)))] });
    case "arm": {
      const wanted = ids(a.ids);
      const found = await listPending(store, { userId, now, ids: wanted });
      if (found.some(({ record }) => record.kind === VAULT_USE)) return toolError("Use the Context app.");
      const chat = ownChatArg(a, session);
      if (chat === undefined) return toolError("Arm an ask in this chat only: name the chat this grant texts in, then try again.");
      const pays = found.filter(({ record }) => isGroupPayAsk(record)).map(({ record }) => record);
      if (pays.some((record) => notTheAsker(record, session) !== null)) return toolError("Ask again: only the asker's own turn puts a payment question to them.");
      try {
        await armForText(store, { userId, ids: wanted, chat, shown: typeof a.shown === "string" ? a.shown : null, now });
      } catch (error) {
        return toolError(`Ask again: ${String(error?.message ?? "not armed").slice(0, 80)}`);
      }
      // Listed newest first; noted oldest first, because the note kept is the last one written.
      await noteArmed(store, pays.toReversed(), { shown: typeof a.shown === "string" ? a.shown : null, now });
      return ok({ armed: wanted.length });
    }
    case "withdraw": {
      const named = ids(a.ids);
      const reach = isGroupGrant(session) ? (await actableEntries(store, session, userId, named, now)).map(({ record }) => record.id) : named;
      await withdrawPending(store, { userId, ids: reach, now });
      return ok({ withdrawn: true });
    }
    case "disarm": {
      const named = await namedEntries(store, session, userId, a.asks, now);
      return ok({ stuck: await disarmRecords(store, named.filter(({ record }) => !isGroupPayAsk(record) || notTheAsker(record, session) === null)) });
    }
    case PAY_STATE: {
      const chat = isGroupGrant(session) ? ownChatArg(a, session) : undefined;
      if (typeof chat !== "string") return toolError("Name the group chat this grant texts in, then try again.");
      return ok(await payState(store, session, { chat, now }));
    }
    case "disarm_texting":
      return ok({ stuck: await disarmTexting(store, { userId, now }) });
    case "disarm_chat": {
      // Every ask armed in this group chat stops listening, anyone's (`approvals.js` `disarmChat`): only ever ending one.
      if (typeof a.chat !== "string" || a.chat === "") return toolError("Pass the chat.");
      // A group chat's grant disarms its own chat and no other (the 1:1 and other groups are not its to end).
      if (isGroupGrant(session) && a.chat !== (session.texChatId ?? null)) return toolError("Disarm this chat's asks only: name the chat this grant texts in, then try again.");
      const disarmed = await disarmChat(store, { chat: a.chat, keep: ids(a.keep), now });
      await noteMovedOn(store, { chat: a.chat, keep: ids(a.keep), now });
      return ok({ disarmed });
    }
    case "revise_email": {
      if (typeof a.id !== "string" || typeof a.body !== "string") return toolError("Pass id and body.");
      // A group chat's grant revises only an ask in its own chat; any other answers as an unknown id does.
      if (isGroupGrant(session) && (await actableRecord(store, session, userId, a.id, now)) === null) return ok({ ok: false, why: "not_found" });
      return ok(await reviseHeldEmail(store, a.id, { userId, body: a.body, now }));
    }
    case "settle":
      if (!settlesByText(session)) return toolError("Only Tex's own texting grants settle an ask by text. Use the grant the text came with, or settle it in the Context app, then try again.");
      return ok(await settleByText(store, session, userId, a, now, replay));
    default:
      return toolError("Pass a known action.");
  }
}

/** A texted yes or no to one armed ask in this chat. Anything else is `not_found`, as a gone ask is. */
async function settleByText(store, session, userId, a, now, replay) {
  const verdict = a.verdict === "approve" || a.verdict === "deny" ? a.verdict : null;
  if (verdict === null || typeof a.id !== "string") return { status: "invalid" };
  // Only an ask armed in the chat the yes came from (`ownChatArg`); any other answers as a gone ask does.
  const chat = ownChatArg(a, session);
  if (chat === undefined) return { status: "not_found" };
  const armed = await listPending(store, { userId, texting: true, chat, now, ids: [a.id] });
  const found = armed.find(({ record }) => record.id === a.id);
  if (!found || found.record.kind === VAULT_USE) return { status: "not_found" };
  const groupPay = isGroupPayAsk(found.record);
  const settled = await settlePending(store, a.id, {
    userId,
    // Before the question is taken: anyone else's yes or no leaves it open, and a yes with two open pays nothing.
    check: async (held) => {
      if (!isGroupPayAsk(held)) return null;
      const refused = notTheAsker(held, session);
      if (refused !== null) return refused;
      if (verdict !== "approve") return null;
      const open = (await listPending(store, { userId, texting: true, chat, now })).filter(({ record }) => isGroupPayAsk(record));
      if (open.length > 1) return { status: "two_open" };
      await noteAnswering(store, held);
      return null;
    },
    action: verdict,
    actorScope: session.scope,
    run: async (held) => {
      if (held.kind === VAULT_PAY) {
        const granted = await grantPay(store, held, { userId, now });
        if (groupPay && !granted.ok) await noteRefused(store, held);
        return { content: [{ type: "text", text: granted.text }], ...(granted.ok ? {} : { isError: true, ...(granted.plain ? { plain: true } : {}) }) };
      }
      return replayAsAsked(store, session, held, (approver) => replay(approver, held));
    },
  });
  return { status: settled.status, ...(settled.reason ? { reason: settled.reason } : {}), record: settled.record ?? null, ...(settled.status === "approved" ? { result: settled.result ?? null } : {}) };
}
