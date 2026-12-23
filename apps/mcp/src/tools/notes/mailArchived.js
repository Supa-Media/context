/**
 * A reply to a thread that is no longer in its live note (SUPA-292). Threads closed for a week are moved to the note's
 * archive copy (`mail/archive.js`), which is a record nobody writes in, so the reply had nowhere to go and was refused.
 * Now it opens a new thread in the live note with the old one's subject, or goes into the open thread that has it
 * already, and the sender is told where the earlier mail is. Nothing in the archive changes.
 *
 * The copies are read as the sender reads any note, so an archived thread they may not see answers as one that never was.
 */

import mail from "../../../../../packages/shared/src/mail.cjs";
import threads from "../../../../../packages/shared/src/texShared/mailThreads.cjs";
import { archiveRootFor, copyPath } from "../../mail/archive.js";
import { fileLine, rootOf } from "./mailThread.js";
import { toolReadNote } from "./read.js";

/** The month the first mail was archived, and how far back a reply is looked for. */
const FIRST_MONTH = Date.UTC(2026, 11, 1);
const MONTHS_BACK = 12;
/** Parts of one month's copy that are read; a note fills one with 256 KB of mail. */
const PARTS = 5;

/** The archive roots a thread may be in, newest first. */
function rootsAt(now) {
  const date = new Date(now);
  const roots = [];
  for (let back = 0; back < MONTHS_BACK; back += 1) {
    const month = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1);
    if (month < FIRST_MONTH) break;
    roots.push(archiveRootFor(month));
  }
  return roots;
}

/** The archived thread `replyTo` names in one copy: `{ topic, path }`, `"none"` in a copy without it, or null for no copy. */
async function inCopy(store, scope, rules, overrides, path, replyTo) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (read?.isError || typeof read?.opened?.text !== "string") return null;
  const { events } = mail.parseMail(read.opened.text);
  const root = rootOf(events, replyTo);
  if (root === null) return "none";
  const thread = threads.threadsOf(events, Date.now(), path).find((each) => each.at === root);
  const named = threads.cleanTopic(thread === undefined ? "" : threads.titleOf(thread));
  return { topic: named.topic ?? "Earlier mail", path };
}

async function archivedThread(store, scope, rules, overrides, { path, replyTo, now }) {
  const found = await Promise.all(
    rootsAt(now).map(async (root) => {
      for (let part = 1; part <= PARTS; part += 1) {
        const answer = await inCopy(store, scope, rules, overrides, copyPath(root, path, part), replyTo);
        if (answer !== "none") return answer;
      }
      return null;
    }),
  );
  return found.find((each) => each !== null) ?? null;
}

/**
 * How to file `line` (as `fileLine` takes it) when its `replyTo` names an archived thread: `{ filed, said }`, or null when
 * no archive copy the sender may read holds it. An ack, a close or a rename has nothing left to change.
 */
export async function archivedReply(store, scope, rules, overrides, line, now = Date.now()) {
  const old = await archivedThread(store, scope, rules, overrides, { path: line.path, replyTo: line.replyTo, now });
  if (old === null) return null;
  if (mail.SILENT_KINDS.includes(line.mailKind)) return { filed: { error: `that thread is closed and was moved to ${old.path}, so there is nothing to change` } };
  const filed = fileLine({ ...line, replyTo: null, topic: old.topic, standing: true });
  return { filed, said: `thread ${line.replyTo} was closed and moved to ${old.path}, so this went into a new thread, "${old.topic}"` };
}
