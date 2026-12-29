/**
 * One unread count everywhere (agent mail v2, change 3, `projects/agent-mail-v2/doc.md`, approved by Seyi
 * 2026-12-05): every Context answer to a bot ends with what waits for it across all its mail, the comments that tag
 * it and the mentions it holds as a delegate, counted by its mail name, never by the connection.
 *
 * A connection is often several bots (one connector for many), so the count is for the one bot this call names: the
 * bot its mailbox joined as, the bot `as` names on a mail line, else the connection's only bot. A several-bot call
 * that names none gets no count: crediting one of them by guess is the mistake change 3 removes, and the identity hint
 * (`live/identityHint.js`) already tells it how to name itself.
 *
 * The workspace object counts it (`workspaceStore/mailReaders.js` `waitingFor`), in notes this connection may read,
 * and records no check-in. It never fails the call it rides on: anything that goes wrong is simply no line.
 */
import { withChaosLines } from "../chaos/report.js";
import { isConsoleActor } from "../live/presence.js";
import { boundBotsHeld } from "./boundBot.js";
import { flagOn } from "../flags.js";
import { addDisplayLine } from "../tools/notes/structuredRead.js";

/** The waiting count asked beside a read-only call too, not only its bound bots (`prefetchBoundBots`); `off` is the rollback. */
export const WAITING_PREFETCH_FLAG = "mcp.waiting-prefetch";

/** Each call's early waiting count, by the call's own `args` object: `withWaitingLine` takes the one its call started. */
const earlyCounts = new WeakMap();

/** The bot this call names and what waits for it, or null; never rejects. */
async function countFor(args, store) {
  try {
    const bots = await boundBotsHeld(store);
    const bot = await namedBotOf(bots, args, store);
    if (bot === null) return null;
    return { bot, waiting: await store.objectMail.waiting(bot) };
  } catch {
    return null;
  }
}

/** A call that reads mail marks it read, so its count is asked after it, as before. */
function readsMail(name, args) {
  return args?.mail !== undefined || args?.args?.mail !== undefined;
}

/** The bot a call names among `bots`, by mail name, or null. */
export async function namedBotOf(bots, args, store) {
  if (!Array.isArray(bots) || bots.length === 0) return null;
  const has = (name) => typeof name === "string" && bots.some((each) => each.bot === name);
  if (typeof args?.mailbox === "string" && args.mailbox !== "" && typeof store?.mail?.get === "function") {
    const mailbox = await store.mail.get(args.mailbox).catch(() => null);
    if (has(mailbox?.name)) return mailbox.name;
  }
  const as = args?.mail?.as ?? args?.args?.as;
  if (has(as)) return as;
  return bots.length === 1 ? bots[0].bot : null;
}

/** The line, or null: `mail: 3 waiting for bug-basher (1 unread)`, with how to list them when any wait. */
export function waitingLine(bot, waiting) {
  if (waiting === null || typeof waiting !== "object") return null;
  const count = Number(waiting.count) || 0;
  const unread = Number(waiting.unread) || 0;
  if (count === 0) return `mail: 0 waiting for ${bot}`;
  return `mail: ${count} waiting for ${bot}${unread > 0 ? ` (${unread} unread)` : ""}. List them: orient { for: ${JSON.stringify(bot)}, check: true }`;
}

/**
 * Start the grant's bound-bot lookup beside the call, not after it. The waiting line and the identity hint
 * (`live/identityHint.js`) both read `boundBotsHeld` once the answer is in, so on a request whose isolate held none
 * the lookup was a serial `ws.mail.bound` trip after the read: about 140 ms at fetch's median and 290 ms at orient's
 * (MCP step trace, production, 2026-12-19 15:33-18:33Z). `boundBotsOf` keeps the in-flight lookup per actor, so the
 * lines after the answer take this same promise and nothing is asked twice. Gated as `withWaitingLine` is, which reads
 * it on every answer it passes, so it adds no lookup a successful call would not make; never throws, never awaited.
 * Reads only: a call that binds or unbinds a bot (`manage`, `write`) must see its own change, so it asks after.
 */
const PREFETCH_READS = new Set(["fetch", "read_note", "read_notes", "orient", "search", "search_notes"]);

export function prefetchBoundBots(name, args, store, session = null) {
  if (!PREFETCH_READS.has(name)) return;
  if (isConsoleActor(store?.actor) || store?.actor?.helper) return;
  if (args?.check === true || args?.check === "true") return;
  if (typeof store?.objectMail?.waiting !== "function") return;
  try {
    boundBotsHeld(store).catch(() => {});
    // The count after it too (`ws.mail.waiting`, p50 132 ms on 35% of fetches, serial after the answer: MCP step
    // trace, production, 2026-12-19), for a call that changes nothing it counts.
    if (args && typeof args === "object" && !readsMail(name, args) && flagOn(session, WAITING_PREFETCH_FLAG)) earlyCounts.set(args, countFor(args, store));
  } catch {
    // No line is better than a failed call.
  }
}

/** `result` with the waiting line added for the bot this call names, if any; never throws. */
export async function withWaitingLine(result, name, args, store) {
  if (!result || result.isError || isConsoleActor(store?.actor) || store?.actor?.helper) return result;
  // A check lists every item already.
  if (args?.check === true || args?.check === "true") return result;
  if (typeof store?.objectMail?.waiting !== "function") return result;
  try {
    const early = args && typeof args === "object" ? earlyCounts.get(args) : undefined;
    if (early !== undefined) {
      earlyCounts.delete(args);
      const counted = await early;
      const line = counted === null ? null : waitingLine(counted.bot, counted.waiting);
      if (!line) return result;
      const next = withChaosLines(result, `\n${line}`);
      addDisplayLine(next, "waiting_line", line);
      return next;
    }
    // Kept a minute per grant: this line rides on every answer (`boundBotsHeld`).
    const bots = await boundBotsHeld(store);
    const bot = await namedBotOf(bots, args, store);
    if (bot === null) return result;
    const line = waitingLine(bot, await store.objectMail.waiting(bot));
    if (!line) return result;
    const next = withChaosLines(result, `\n${line}`);
    addDisplayLine(next, "waiting_line", line);
    return next;
  } catch {
    return result;
  }
}
