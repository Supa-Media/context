/**
 * The line that ends any answer to an agent that passed its `mailbox`, when
 * mail is new for it (`tools/notes/mail.js`, `docs/decisions/note-mail.md`).
 *
 * This is the whole of "being told": a server cannot wake an agent, but the
 * agent calls us all the time, so every answer can carry the news. It costs a
 * control-plane lookup and one read of the mail's note (one call to its
 * workspace object where the note lives there, which counts the new lines
 * itself: `workspaceStore/mailOps.js`), only on calls that pass a mailbox, and it never fails the call it rides on: anything that goes
 * wrong is simply no line.
 *
 * The note is read through `readNoteForGateway` against the store for the
 * mailbox's workspace, so what the line counts is exactly what `read_note`
 * would show this connection now: a note it can no longer see has no news.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { readNoteForGateway } from "../tools/dispatch.js";
import { flagOn } from "../flags.js";
import { phase } from "../mcp/phase.js";
import { canSee } from "../privacy/engine.js";
import { loadPrivacyState } from "../privacy/state.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { parseRead } from "../tools/notes/comment.js";
import { withChaosLines } from "../chaos/report.js";
import { boundBotsOf } from "./boundBot.js";
import { addDisplayLine } from "../tools/notes/structuredRead.js";

/** The footer counts from the mail note's Markdown, never its editing history (`markdownOf`); `off` is the rollback. */
export const FOOTER_MARKDOWN_FLAG = "mcp.mail-footer-markdown";

/** The store and scope that reach `workspaceId` for this request, or null. */
async function storeFor(workspaceId, { store, session, targetStore, target }) {
  if (target && targetStore?.mail?.workspaceId === workspaceId) return { store: targetStore, scope: target.scope };
  if (store?.mail?.workspaceId === workspaceId) return { store, scope: session.scope };
  const entry = (session?.workspaces || []).find((covered) => covered.workspaceId === workspaceId);
  if (!entry?.slug || typeof store?.openContext !== "function") return null;
  const opened = await store.openContext(`@${entry.slug}`);
  return { store: opened.store, scope: opened.session.scope };
}

/**
 * The footer for this mailbox, or null. `where` is `{ store, session,
 * targetStore, target }` from the call.
 */
export async function mailFooter(mailboxId, where) {
  if (typeof mailboxId !== "string" || !mailboxId) return null;
  const next = where.store?.explicitToolContract?.next;
  const lookup = where.targetStore?.mail ?? where.store?.mail;
  if (typeof lookup?.get !== "function") return null;
  const mailbox = await lookup.get(mailboxId).catch(() => null);
  if (!mailbox) return `mail: mailbox ${mailboxId} is not one this connection joined; join a note's mail with ${next?.joinMail ?? 'write { action: "mail", args: { join } }'}`;
  const reach = await storeFor(mailbox.workspaceId, where);
  if (!reach) return null;
  // A connection bound as bots hears only its bots' mail (2026-11-26, Dev: "whenever an mcp call is made it tells you
  // what mail you have, we probably are not showing the right mail"). Before binding, every bot on a shared connection
  // joined as its app ("cursor"), so one mailbox heard every bot's mail; such a mailbox is no longer read for them.
  const bots = await boundBotsOf(reach.store).catch(() => []);
  if (bots.length > 0 && !bots.some((each) => each.bot === mailbox.name)) {
    const list = bots.map((each) => `"${each.bot}"`).join(" or ");
    return `mail: mailbox ${mailboxId} joined ${mailbox.path} as "${mailbox.name}", which is not a bot this connection is, so it is not read for you. Join that note's mail again as yourself (${list}) and pass the new mailbox`;
  }
  // Where the note lives in its workspace object, the object counts what is new itself: one call, no note read.
  const timed = (name, run) => phase(where.store, name, run);
  const counted = (await timed("mail_footer_since", () => reach.store.objectMail?.since(mailbox.path, mailbox.name, mailbox.readThrough))) ?? null;
  if (counted !== null) return counted.found === true ? footerLine(counted.fresh ?? [], mailbox, counted.path || mailbox.path, mailboxId, next) : null;
  if (flagOn(where.session, FOOTER_MARKDOWN_FLAG)) {
    const text = await timed("mail_footer_markdown", () => markdownOf(reach.store, reach.scope, mailbox.path));
    if (text === null) return null;
    return footerLine(mail.newFor(mail.parseMail(text).events, mailbox.name, mailbox.readThrough), mailbox, mailbox.path, mailboxId, next);
  }
  const read = await timed("mail_footer_read", () => readNoteForGateway(reach.store, reach.scope, mailbox.path));
  if (read?.isError) return null;
  const parsed = parseRead(read);
  if (!parsed) return null;
  const fresh = mail.newFor(mail.parseMail(parsed.body).events, mailbox.name, mailbox.readThrough);
  return footerLine(fresh, mailbox, parsed.fields.path || mailbox.path, mailboxId, next);
}

/**
 * The mail note's Markdown alone, for the footer's count, or null: a note this connection may not see (`canSee`, as
 * `read_note` decides it), one not there, or no access rules. `read_note` also reads the note's editing history (in
 * an object-home workspace, `ws.collab.read` replays it): on a long, append-heavy mail note that was the slowest step
 * of orient (p50 2.9 s on 18% of orients, MCP step trace, production, 2026-12-19), for a line that needs only the mail
 * lines the Markdown holds. A sealed note's Markdown holds no mail lines, so it counts nothing, as before.
 */
async function markdownOf(store, scope, path) {
  const privacy = await loadPrivacyState(store);
  if (privacy.error || !canSee(path, scope, privacy.rules, privacy.overrides)) return null;
  const object = await getWithLegacyFallback(store, path);
  if (!object || typeof object.text !== "function") return null;
  const text = await object.text();
  return typeof text === "string" ? text : null;
}

/** The line for what is new, or null when nothing is. */
function footerLine(fresh, mailbox, path, mailboxId, next) {
  if (!fresh.length) return null;
  const toYou = fresh.filter((event) => event.to === mailbox.name).length;
  const from = [...new Set(fresh.map((event) => event.from))].join(", ");
  return (
    `mail: ${fresh.length} new for ${mailbox.name} in ${path}` +
    `${toYou ? ` (${toYou} to you)` : ""}, from ${from}. ` +
    `Read it: ${next?.readMail(JSON.stringify(path), JSON.stringify(mailboxId)) ?? `fetch { id: ${JSON.stringify(path)}, args: { mail: true }, mailbox: ${JSON.stringify(mailboxId)} }`}`
  );
}

/** `result` with the footer added, if there is one; never throws. */
export async function withMailFooter(result, args, name, where) {
  if (typeof args?.mailbox !== "string" || !result || result.isError) return result;
  // That call just read the mail, and marked it read.
  if (name === "read_note" && args.mail !== undefined) return result;
  try {
    const line = await mailFooter(args.mailbox, where);
    if (!line) return result;
    const next = withChaosLines(result, `\n${line}`);
    addDisplayLine(next, "mail_footer", line);
    return next;
  } catch {
    return result;
  }
}
