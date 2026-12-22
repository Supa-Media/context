/**
 * `read_note`'s `mail` argument: a note's mail instead of its text. It lived at the foot of `mail.js`, the send path;
 * it is its own file so the reads can change without touching a send (SUPA-292, "Load mail fast for the page and
 * bots").
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import { toolError, toolText } from "../results.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { mailboxFor, members } from "./mail.js";
import { byThread, describeThreaded } from "./mailThread.js";

const { newFor, parseMail } = mail;

/** The most entries one read returns: the newest ones. */
export const READ_LIMIT = 100;

/** `read_note`'s `mail` argument: the note's mail instead of its text. */
export async function toolReadMail(store, scope, rules, overrides, args) {
  if (args.mail === "true") args = { ...args, mail: true };
  if (args.mail !== true && args.mail !== "all" && args.mail !== "new") {
    return toolError('mail must be true (new mail, or all of it without a mailbox), "new" or "all": pass one of those');
  }
  const read = await toolReadNote(store, scope, rules, overrides, args.path);
  if (read?.isError) return read;
  const parsed = parseRead(read);
  if (!parsed || !parsed.fields.etag) return toolError("this note has no mail: read it without mail, or join its mail first with mail { join }");
  const path = parsed.fields.path;
  const found = await mailboxFor(store, args, path);
  if (found.error) return toolError(found.error);
  const { events } = parseMail(parsed.body);
  const mailbox = found.mailbox;
  const all = args.mail === "all" || !mailbox;
  if (args.mail === "new" && !mailbox) return toolError('mail: "new" needs your mailbox; pass mailbox, or mail: "all"');
  const chosen = all ? events : newFor(events, mailbox.name, mailbox.readThrough);
  const shown = chosen.slice(-READ_LIMIT);
  const lines = [`etag: ${parsed.fields.etag}`, `path: ${path}`];
  const names = members(events);
  lines.push(`mail: ${events.filter((event) => event.kind === "mail").length} messages; joined: ${names.length ? names.join(", ") : "nobody yet"}`);
  if (mailbox) lines.push(`you: ${mailbox.name}`);
  const heading = all
    ? shown.length
      ? `All mail${chosen.length > shown.length ? ` (the newest ${shown.length} of ${chosen.length})` : ""}:`
      : "No mail on this note yet."
    : shown.length
      ? `New for you (${chosen.length}), by thread:`
      : `Nothing new for you. Pass mail: "all" to read everything.`;
  // New mail comes grouped by thread, each headed by how it stands (draft 3 §3); all of it stays in the note's order.
  const body = all ? shown.map(describeThreaded).join("\n") : byThread(shown, events);
  // Read through the newest entry this answer covered, so the footer goes
  // quiet until somebody writes again.
  if (mailbox && events.length) {
    const newest = events.reduce((max, event) => (Date.parse(event.at) > Date.parse(max) ? event.at : max), events[0].at);
    await store.mail.read(mailbox.mailboxId, newest).catch(() => {});
  }
  return toolText(`${lines.join("\n")}\n\n${heading}${body ? `\n${body}` : ""}`);
}
