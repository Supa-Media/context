// Leaving a note's mail (`write mail { leave: true }`), moved out of `mail.js` to keep that file under the size limit.
import mail from "../../../../../packages/shared/src/mail.cjs";
import comments from "../../../../../packages/shared/src/comments.cjs";
import { toolError, toolText } from "../results.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { boundBotsOf } from "../../mail/boundBot.js";
import { appFor, botAppFor, mailboxFor, members, signedAs } from "./mail.js";

const { appendMail, mailName, parseMail } = mail;

/**
 * `write { action: "mail", path, args: { leave: true } }`: this connection leaves the note's mail (Grok Bot, 2026-12-04:
 * a join could never be released). Its own joins on the note go (`functions/noteMail.ts` `leaveMailbox`): every name
 * it joined as, the one its `mailbox` joined as, or the one `as` names. Each name it left that the note lists gets a
 * `left` line (`mail.cjs`), so the roster drops it and a thread waiting on it stops waiting (`mailThreads.cjs`).
 * Nothing is delivered to it after, and the name is free for another connection. Leaving twice is harmless.
 */
export async function toolLeaveMail(store, scope, rules, overrides, args) {
  const request = args.mail;
  if (request.leave !== true) return toolError("mail.leave is true, to leave this note's mail; pass leave: true");
  const extra = ["join", "text", "to", "kind", "topic", "reply_to", "used", "wait", "read_only", "device", "standing", "close", "rename"].find((key) => request[key] !== undefined);
  if (extra) return toolError(`mail.leave goes alone (with as, to leave one name): drop ${extra}, then leave again`);
  if (request.as !== undefined && !mailName(request.as)) return toolError('mail.as is the name to leave as, a mail name such as "builder"; pass that, or leave it out to leave every name this connection joined as');
  if (typeof store.mail?.leave !== "function") return toolError("mail needs a Context account; this deployment has none, so there is no join to leave");
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.path) return toolError("this note cannot carry mail: leave mail on a plain Markdown note");
  const path = parsed.fields.path;
  const found = await mailboxFor(store, args, path);
  if (found.error) return toolError(found.error);
  const name = request.as !== undefined ? mailName(request.as) : (found.mailbox?.name ?? undefined);
  const answer = await store.mail.leave(path, name).catch(() => null);
  if (!answer || !Array.isArray(answer.left)) return toolError("permission denied: Context refused leaving this note's mail from this connection. Check the connection is still signed in, then leave again");
  if (answer.left.length === 0) return toolText(`mail: this connection had not joined ${path}'s mail${name ? ` as "${name}"` : ""}, so there was nothing to leave`);
  // A `left` line for each name the note still lists, signed as its join was: by the bot it is, else by the app.
  const helper = store.actor?.helper ?? null;
  const bots = helper ? [] : await boundBotsOf(store);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const again = attempt === 0 ? read : await toolReadNote(store, scope, rules, overrides, path);
    const current = again?.isError ? null : parseRead(again);
    if (!current?.fields?.etag) break;
    let text = current.body;
    const listed = members(parseMail(text).events);
    const at = new Date().toISOString();
    let wrote = false;
    for (const left of answer.left.filter((each) => listed.includes(each))) {
      const bot = bots.find((each) => each.bot === left);
      const outcome = appendMail(text, { kind: "left", from: left, app: bot ? botAppFor(bot, store.actor) : appFor(store.actor), at });
      if (outcome.error) continue;
      text = comments.applyChanges(text, outcome.changes);
      wrote = true;
    }
    if (!wrote) break;
    const written = await toolWriteNote(store, scope, rules, overrides, { path, content: text, expected_etag: current.fields.etag, summary: `left this note's mail as ${answer.left.join(", ")}` }, { mailOwn: true, ...(answer.left.length === 1 ? { as: answer.left[0] } : {}) });
    if (written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "") && attempt === 0) continue;
    if (written?.isError) return toolText(`mail: left ${path} as ${answer.left.join(", ")}; the note's left line was not written (${written.content?.[0]?.text ?? "refused"}), so its roster may still list you`);
    break;
  }
  return signedAs(toolText(`mail: left ${path} as ${answer.left.join(", ")}. Nothing here reaches you now, and stop passing that mailbox. Join again with mail { join } to come back`), answer.left.length === 1 ? answer.left[0] : null);
}
