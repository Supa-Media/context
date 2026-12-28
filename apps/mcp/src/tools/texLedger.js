/**
 * `tex_ledger`: TEX READS AND WRITES A CHAT'S LEDGER THROUGH CONTEXT, NOT BY HOLDING THE STORE.
 *
 * Tex is becoming an MCP client of Context like any other (docs/decisions/texting-assistant/tex-service.md). A chat's
 * ledger (`texStore/ledger.js`, with the rounds, frozen modules and warm prefix kept beside it) lives in the chat's
 * Tex Durable Object, which only the gateway reaches. Tex used to call `store.texLedger(group)` and the methods of what
 * it answered; now it names the method here and the gateway calls it, on the very same ledger:
 *
 *   - Only Tex's own code reaches this action (`callTexAction` in `session.js`, the Tex service's door), never a
 *     model's tool call: it is not in the registry, so `callToolForSession` answers it as an unknown tool.
 *   - Which ledger is exactly what `store.texLedger(group)` answers for the session's own store
 *     (`store/texRouting.js`): `group` null is the person's own (`person:<workspaceId>`), a group key is that chat's
 *     only when the store was built for it. Nothing here widens that: any other answers as no ledger at all.
 *   - With no group, every op takes the session check in `ownWorkspaceSession.js` before the store is asked.
 *   - Only the methods Tex's call sites use (`OPS`); `wipe`, `chats` and anything else are refused. The chat inside a
 *     ledger is checked by the ledger itself, as it always was.
 *   - A bot's own run is answered from the bot's own store and no other (`botLedger.js`).
 *   - A read shows the prompt words a developer's turn kept only until their date (`texStore/capturedPrompt.js`).
 *   - Every answer is JSON: `{ value }` for a method's answer, `{ methods, keeps }` for `open` (the methods the ledger
 *     has, so Tex's `typeof ledger.x === "function"` checks read as before, and whether the store keeps ledgers at
 *     all, its `typeof store.texLedger === "function"`). A method that throws answers an error result carrying its
 *     name, message and code, which Tex's wrapper (`Supa-Media/tex:tex/gateway/agent/ledgerDoor.js`) throws again.
 */

import { ownWorkspaceSession } from "./ownWorkspaceSession.js";
import { datedCaptures } from "../texStore/capturedPrompt.js";
import { toolError } from "./results.js";
import { BOT_LEDGER_OPS, botLedgerOf, isBotChat, runningBot } from "./botLedger.js";

export const TEX_LEDGER_TOOL = "tex_ledger";

/** Each op, the ledger method it calls and the arguments it passes, in order. */
const OPS = Object.freeze({
  append: { method: "append", args: ["chat", "entries"] },
  prepend: { method: "prepend", args: ["chat", "entries"] },
  read: { method: "read", args: ["chat", "options"] },
  oldest: { method: "oldest", args: ["chat"] },
  keep_rounds: { method: "keepRounds", args: ["chat", "key", "data"] },
  rounds_of: { method: "roundsOf", args: ["chat", "key"] },
  forget_rounds: { method: "forgetRounds", args: ["chat", "key"] },
  keep_frozen: { method: "keepFrozen", args: ["chat", "step", "data"] },
  frozen_of: { method: "frozenOf", args: ["chat", "step"] },
  keep_warm: { method: "keepWarm", args: ["chat", "data"] },
  warm_of: { method: "warmOf", args: ["chat"] },
  warm_used: { method: "warmUsed", args: ["chat"] },
});

/** The most reads one `read_many` call carries. */
export const MAX_READS = 8;

/** The ledger methods this action can call, by their names on the ledger. */
export const TEX_LEDGER_METHODS = Object.freeze(Object.values(OPS).map(({ method }) => method));

const ok = (data) => ({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });

/** The session's own store's ledger for `group`, as `store.texLedger` answers it, or null. */
function ledgerOf(store, group) {
  if (typeof store?.texLedger !== "function") return null;
  if (group !== null && typeof group !== "string") return null;
  return store.texLedger(group) ?? null;
}

/**
 * One `tex_ledger` call: `{ op, group, chat, ... }` on the session's own store. `group` is null (or left out) for
 * the person's own chat, or a group chat's key. `session` is the call's own, from the control plane.
 */
export async function texLedgerAction(store, args, session) {
  const a = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const group = a.group === undefined ? null : a.group;
  if (runningBot(session) !== null) return await botLedgerAction(store, a, group, session);
  if (group === null && !ownWorkspaceSession(session)) return toolError("No ledger for this connection. Name a group chat's key, or connect to your own personal workspace, then try again.");
  if (a.op === "open") {
    const ledger = ledgerOf(store, group);
    return ok({ methods: ledger === null ? null : TEX_LEDGER_METHODS.filter((method) => typeof ledger[method] === "function"), keeps: typeof store?.texLedger === "function" });
  }
  if (a.op === "read_many") return await readMany(ledgerOf(store, group), a.reads);
  return await oneCall(ledgerOf(store, group), a);
}

/** The same call from a bot's run: its own ledger, by its grant, and only the ops and chats a bot has. */
async function botLedgerAction(store, a, group, session) {
  if (group !== null) return toolError("A bot's run has its own chats only. Leave group out, then try again.");
  if (!BOT_LEDGER_OPS.includes(a.op)) return toolError(`Pass one of these ops: ${BOT_LEDGER_OPS.join(", ")}.`);
  const chats = a.op === "open" ? [] : a.op === "read_many" ? (Array.isArray(a.reads) ? a.reads.map((read) => read?.chat) : []) : [a.chat];
  if (!chats.every(isBotChat)) return toolError("A bot keeps the chats texts and texts.threads. Name one of them, then try again.");
  let ledger;
  try {
    ledger = await botLedgerOf(store, session);
  } catch {
    // Not "no store": a run told that would go on without keeping what it said.
    return toolError("The bot's chats could not be reached just now. Try again.");
  }
  if (a.op === "open") return ok({ methods: ledger === null ? null : ["append", "read"], keeps: ledger !== null });
  return a.op === "read_many" ? await readMany(ledger, a.reads) : await oneCall(ledger, a);
}

/** One op of `OPS` on `ledger`. */
async function oneCall(ledger, a) {
  const op = typeof a.op === "string" && Object.hasOwn(OPS, a.op) ? OPS[a.op] : null;
  if (op === null) return toolError("Pass a known op.");
  if (ledger === null || typeof ledger[op.method] !== "function") return toolError("No ledger here. Call op open to see which methods this chat's ledger has, then try again.");
  try {
    const answer = await ledger[op.method](...op.args.map((name) => a[name]));
    const value = op.method === "read" ? datedCaptures(answer) : answer;
    return ok(value === undefined ? {} : { value });
  } catch (error) {
    const name = typeof error?.name === "string" ? error.name : "Error";
    const message = typeof error?.message === "string" ? error.message : String(error);
    const code = typeof error?.code === "string" ? { code: error.code } : {};
    return { isError: true, content: [{ type: "text", text: message }], structuredContent: { error: { name, message, ...code } } };
  }
}

/**
 * `read_many`: several `read`s of the same ledger in one call, so a caller that needs a few (the judge's facts,
 * `decideDoor.js` `nowFacts`) crosses the door once. Each read is `{ chat, options }`, answered in order as
 * `{ value }` or `{ error: { name, message } }`; one failing never fails the others. At most `MAX_READS`.
 */
async function readMany(ledger, reads) {
  if (!Array.isArray(reads) || reads.length === 0 || reads.length > MAX_READS) return toolError(`Pass reads: 1 to ${MAX_READS} of { chat, options }.`);
  if (ledger === null || typeof ledger.read !== "function") return toolError("No ledger here. Call op open to see which methods this chat's ledger has, then try again.");
  const value = await Promise.all(
    reads.map(async (one) => {
      try {
        const read = one && typeof one === "object" && !Array.isArray(one) ? one : {};
        const answer = datedCaptures(await ledger.read(read.chat, read.options));
        return answer === undefined ? {} : { value: answer };
      } catch (error) {
        return { error: { name: typeof error?.name === "string" ? error.name : "Error", message: typeof error?.message === "string" ? error.message : String(error) } };
      }
    }),
  );
  return ok({ value });
}
