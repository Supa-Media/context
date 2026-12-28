/**
 * Position mail in `write mail` (SUPA-234, `@supa projects/organization-and-authority/position-messaging/brief.md`):
 * a bot writes to a position without choosing a note, and answers an ask by its reference.
 *
 * - `path: "inbox/mail/direct"` (or the old `mail/direct`) with `to: "role:<position>"` (and `position`, the one you act as, when you work several):
 *   the line goes to the one conversation between the two positions, `inbox/mail/direct/pos-A--pos-B.md`, made on its first
 *   line. A line there that is not `kind: "ask"` is an FYI and owes nobody anything.
 * - `reply_to: "r_…"`, the reference an ask in your check-in carries: the reply goes into that ask's own note and
 *   thread, wherever it is (a legacy thread is answered where it was asked), and settles that ask and nothing else; its
 *   receipt is returned, and a retry returns the same receipt without writing again.
 * - `reply_to: "r_…"` with `kind: "ack"` ("on it", "PR opened: <link>"): the line goes into that ask's thread and marks
 *   the ask as being worked on by you, for two hours from your latest ack; it settles nothing.
 * - A line to a position that names no reference settles nothing. When the position you act as owes the other one
 *   open asks, they are listed with their references, so the answer can be sent again where it belongs.
 *
 * Who may act as a position is read from the live chart in the workspace object on every call (its holder, or the
 * Executive assistant with its person's `mail` power); a stale or foreign reference is refused with no detail. A bound
 * bot, a bot's helper, or a person's own connection bound as no bot (as the position they hold) sends it here.
 */
import mail from "../../../../../packages/shared/src/mail.cjs";
import { toolError, toolText } from "../results.js";
import { answerMinutes } from "../../asks/askPolicy.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { askDueAt, easternLabel } from "../../workspaceStore/askDue.js";
import { dueWithin } from "../../workspaceStore/asks/answerBy.js";
import { toolReadNote } from "./read.js";
import { AS_SEAT } from "./fourMessages.js";
import { dropRead, keepRead } from "./readAhead.js";
import { toolWriteNote } from "./write.js";

const { mailName } = mail;
const REF = /^r_[a-z2-7]{20}$/;
// The conversation folder, or the old `mail/direct` name for it (bots taught it before 2026-12-16), lands in the same note.
const DIRECT = /^(?:inbox\/mail\/direct|mail\/direct)\/?$/;

/** The one conversation between two numbered positions: `inbox/mail/direct/pos-A--pos-B.md`, the numbers sorted. */
export const directPathOf = (a, b) => {
  const [x, y] = [Number(a.slice(4)), Number(b.slice(4))].sort((p, q) => p - q);
  return `inbox/mail/direct/pos-${x}--pos-${y}.md`;
};
const numbered = (id) => typeof id === "string" && /^pos-[1-9]\d*$/.test(id);

/** Whether this `write mail` call is position mail: a reply by reference, or a line to the conversation folder. */
export function isPositionMail(args) {
  const request = args?.mail;
  if (!request || typeof request !== "object") return false;
  // A line to `mail/direct` that names a bot rather than a position is bot-to-bot mail (`mailBotPair.js`).
  const toBot = typeof request.to === "string" && request.to.trim() !== "" && !request.to.startsWith("role:");
  return (typeof request.reply_to === "string" && REF.test(request.reply_to)) || (typeof args.path === "string" && DIRECT.test(args.path.trim()) && !toBot);
}

async function senderOf(store, request) {
  const helper = store.actor?.helper ?? null;
  if (helper) return { by: helper.mail, as: undefined };
  const bots = await boundBotsOf(store);
  const named = request.as === undefined ? null : mailName(request.as);
  if (named && bots.some((each) => each.bot === named)) return { by: named, as: named };
  if (request.as === undefined && bots.length === 1) return { by: bots[0].bot, as: bots[0].bot };
  // A person's own connection, bound as no bot, writes as a position they hold (Dev2, 2026-12-16: "anything should be
  // able to be done through the MCP"). The object checks the account against the reader it was asked for.
  const userId = typeof store.actor?.userId === "string" ? store.actor.userId : "";
  if (!bots.length && request.as === undefined && userId !== "") return { by: userId, as: undefined, human: true };
  return {
    error: bots.length
      ? `position mail needs the bot you write as: pass as (${bots.map((each) => `"${each.bot}"`).join(" or ")})`
      : "position mail needs a person's account or a bot: bind this connection as one with manage area { bind_bot }, or answer in the app",
  };
}

const REFUSED = {
  access: (position) => `refused: you cannot act as ${position ?? "that position"} now. Check the org chart (manage project_authority { action: "chart" })`,
  which: (positions) => `you act as several positions (${positions.join(", ")}): pass mail.position, the one this line is from`,
  stale: () => "refused: that reference is stale or not yours to answer. Check in again (orient { for, check: true }) and answer from the asks it lists",
};

/**
 * Before `write mail` runs: `{args}` to send with (the note, thread, recipient and signer filled in), `{result}` when
 * the call is already answered (a retry of an answered ask) or refused, and `after` to run once the line is written.
 */
export async function preparePositionMail(store, scope, rules, overrides, args) {
  const bots = store.objectBots;
  if (typeof bots?.position !== "function") return { result: toolError("position mail needs a workspace kept in its own object; write to the note instead") };
  const { position: requested, ...request } = args.mail;
  const sender = await senderOf(store, request);
  if (sender.error) return { result: toolError(sender.error) };
  const { by } = sender;
  const human = sender.human === true;
  const as = typeof requested === "string" && requested.trim() !== "" ? requested.trim().replace(/^role:/, "") : null;
  if (typeof request.reply_to === "string" && REF.test(request.reply_to)) {
    const ref = request.reply_to;
    const acts = await bots.position("acts", { by, as, human });
    if (!acts) return { result: toolError("position mail could not be read right now; try again") };
    if (!acts.ok) return { result: toolError(acts.error === "which" ? REFUSED.which(acts.positions) : REFUSED.access(as)) };
    const check = await bots.position("answerable", { by, as: acts.position, ref, human });
    if (!check) return { result: toolError("position mail could not be read right now; try again") };
    if (!check.ok) return { result: toolError(check.error === "access" ? REFUSED.access(acts.position) : REFUSED.stale()) };
    const answered = (receipt) =>
      `mail: answered ${ref} in ${check.path} (thread ${check.thread}) as ${check.signer}; it settles that ask only. Receipt ${receipt}`;
    if (check.repeat) return { result: toolText(`${answered(check.receipt)} (already sent; nothing new was written)`) };
    const { topic: _topic, ...reply } = request;
    const picking = request.kind === "ack" || request.kind === "update";
    return {
      args: {
        ...args,
        path: check.path,
        [AS_SEAT]: check.position ?? acts.position,
        // In a conversation the answer goes to the asking position, which it wakes; in a legacy note it stays in its
        // thread as before, addressed to nobody new.
        mail: { ...reply, reply_to: check.thread, ...(check.fromPosition && request.to === undefined && !picking && /^inbox\/mail\/direct\//.test(check.path) ? { to: `role:${check.fromPosition}` } : {}), ...(sender.as ? { as: sender.as } : {}) },
      },
      after: async (result) => {
        if (picking) {
          const started = await bots.position("start", { by, as: acts.position, ref, human });
          if (!started?.ok) return withLine(result, `mail: the ack was written, but ${ref} was not marked as being worked on; send it again with the same reply_to`);
          return withLine(result, `mail: ${ref} in ${check.path} (thread ${check.thread}) is marked as being worked on by ${check.signer} for two hours from this ack; it is still owed until you answer it`);
        }
        const done = await bots.position("settle", { by, as: acts.position, ref, human });
        if (!done?.ok || !done.receipt) return withLine(result, `mail: the line was written, but ${ref} was not settled; send it again with the same reply_to to settle it`);
        return withLine(result, answered(done.receipt));
      },
    };
  }
  // A line to the conversation between this position and the one named in `to`.
  const to = typeof request.to === "string" && request.to.startsWith("role:") ? request.to.slice(5) : null;
  if (to === null) return { result: toolError('mail to "inbox/mail/direct" goes to a position: pass to: "role:<position id or slug>"') };
  const acts = await bots.position("acts", { by, as, to, human });
  if (!acts) return { result: toolError("position mail could not be read right now; try again") };
  if (!acts.ok) return { result: toolError(acts.error === "which" ? REFUSED.which(acts.positions) : REFUSED.access(as)) };
  if (!acts.to) return { result: toolError(`refused: "${to}" is no position in the org chart`) };
  if (!numbered(acts.position) || !numbered(acts.to) || acts.position === acts.to) {
    return { result: toolError("position conversations are between two different numbered positions (pos-N); give both position notes a pos: number") };
  }
  const path = directPathOf(acts.position, acts.to);
  // Beside it, what this line might have meant to answer: the open asks from `to` this position works. None is settled.
  const [made, candidates] = await Promise.all([
    makeConversation(store, scope, rules, overrides, path, acts.position, acts.to, acts.titles ?? {}),
    request.reply_to === undefined ? bots.position("candidates", { by, as: acts.position, to: acts.to, human }) : null,
  ]);
  if (made) return { result: toolError(made) };
  return {
    args: { ...args, path, mail: { ...request, to: `role:${acts.to}`, ...(sender.as ? { as: sender.as } : {}) } },
    after: async (sent) => {
      const result = request.kind === "ask" && acts.toBot === true && !human ? withLine(sent, await dueLine(store, acts.to, request.text)) : sent;
      const open = candidates?.ok ? candidates.items : [];
      if (open.length === 0) return result;
      const list = open.slice(0, 10).map((item) => `${item.ref} (${item.path}, thread ${item.thread})`).join("; ");
      return withLine(result, `mail: this line answers no ask. ${acts.to} is still owed by ${acts.position}: ${list}. To answer one, send again with reply_to: "<its reference>"`);
    },
  };
}

/** When the bot asked is due to answer, and that a later time the ask names does not move it; null with no limit set. */
async function dueLine(store, to, text) {
  const at = Date.now();
  const minutes = await answerMinutes(store);
  const due = dueWithin(minutes, text, at);
  if (due === null) return null;
  const later = (askDueAt(text, at) ?? 0) > due ? ", not the later time you gave" : "";
  return `mail: ${to} owes you an answer by ${easternLabel(due)}${later}. Bots here answer each other within ${minutes} minutes. If it is late, your check-in says so: ask whoever else can do it, or their manager`;
}

/** `write mail` for position mail: prepared, sent through `send` (the ordinary mail path), then settled or annotated. */
export async function sendPositionMail(store, scope, rules, overrides, args, send) {
  try {
    const prepared = await preparePositionMail(store, scope, rules, overrides, args);
    if (prepared.result) return prepared.result;
    const sent = await send(prepared.args);
    return sent?.isError ? sent : await prepared.after(sent);
  } finally {
    // Refused before the note was needed, or thrown on the way: what was read for this line is not the next one's.
    dropRead(store);
  }
}

/** Makes the conversation note on its first line; null when it is there, else the refusal's text. */
async function makeConversation(store, scope, rules, overrides, path, a, b, titles = {}) {
  const read = keepRead(store, path, await toolReadNote(store, scope, rules, overrides, path));
  if (!read?.isError) return null;
  const said = (read?.content ?? []).map((part) => part.text ?? "").join("\n");
  if (!/not found/i.test(said)) return said;
  const [x, y] = [a, b].sort((p, q) => Number(p.slice(4)) - Number(q.slice(4)));
  const written = await toolWriteNote(store, scope, rules, overrides, { path, content: conversationText(x, y, titles), summary: "made this position conversation" }, { mailOwn: true, mustCreate: true });
  if (!written?.isError) return null;
  const again = keepRead(store, path, await toolReadNote(store, scope, rules, overrides, path));
  return again?.isError ? (written.content ?? []).map((part) => part.text ?? "").join("\n") : null;
}

/**
 * A new conversation's text: each position's title in front matter (`positions:`, which the app reads so a line to
 * `role:pos-4` shows its title) and in the heading, the id where the chart gives no title (Dev2, 2026-12-16: "can we
 * show the position title at all?").
 */
export function conversationText(x, y, titles = {}) {
  const clean = (value) => (typeof value === "string" ? value.replace(/[\r\n"]/g, " ").trim() : "");
  const named = (id) => clean(titles[id]) || id;
  const lines = [x, y].filter((id) => clean(titles[id])).map((id) => `  ${id}: "${clean(titles[id])}"`);
  const front = lines.length ? `---\npositions:\n${lines.join("\n")}\n---\n` : "";
  return `${front}# Mail between ${named(x)} and ${named(y)}\n`;
}

function withLine(result, line) {
  if (line === null || !result || result.isError || !Array.isArray(result.content) || typeof result.content[0]?.text !== "string") return result;
  return { ...result, content: [{ ...result.content[0], text: `${result.content[0].text}\n${line}` }, ...result.content.slice(1)] };
}
