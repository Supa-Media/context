/**
 * A mail note's rollover: once its mail block passes a cap, its history moves to an archive copy and the live note keeps
 * only its open threads and joins (2026-12-14: one bot's mail note had
 * grown to about 960K characters and 1,124 events, and each post rewrote it whole, about 3.5 MB with its collaboration
 * state, every 10 to 30 s, which queued the whole workspace object. The owner asked for a cap on mail per note; plan reviewed in
 * t_mok8, 2026-12-14).
 *
 * - The live path never changes: a sibling such as `mail/<sender>-2.md` would read as another sender's mailbox.
 * - The history is the note's whole text, byte for byte, at `archive/mail-YYYY-MM/<path stem>--<newest event>.md`. The
 *   newest event of the rolled text changes on every roll, so no two rolls share a name, and two racers that read one
 *   text name one copy. Every reader of agent mail already skips `archive/` (`archive.js`).
 * - The live note is `planArchive`'s text (open threads with their ids and times, every join and leave), with one back
 *   link above its mail block, `Earlier mail in this note: <copy>.`, replaced on each roll. The copy holds the link it had,
 *   so the copies chain back, newest first, from the live note.
 * - A roll is written as `mail_archive` writes: the copy create-only, read back byte for byte, then the live note against
 *   the etag it was planned from. A racer whose live write loses leaves a copy every line of which is in the winner's
 *   (the winner's etag-checked write could only follow the newest text), logged `mail_rollover_orphan`.
 * - Churn guard: a roll happens only when what stays is at most half the cap, so a note full of open threads does not
 *   roll on every post; past that, it rolls when that at least halves the block. Past `FORCE_CHARS` with neither, it logs
 *   `mail_rollover_stuck` at each step of growth, for an alert.
 *
 * Off unless `MAIL_ROLLOVER` (the gateway's env) is `*` or names the workspace id among commas.
 */

import mail from "../../../../packages/shared/src/mail.cjs";
import { archiveRootFor, isAgentMailNote, planArchive } from "./archive.js";

const { parseMail } = mail;

/** The mail block's characters past which a note rolls. */
export const ROLL_CHARS = 128 * 1024;
/** The mail lines (joins included) past which a note rolls. */
export const ROLL_EVENTS = 200;
/** What may stay in the live note after a roll, at most: half the cap, so a roll is not followed by another at once. */
export const KEEP_CHARS = ROLL_CHARS / 2;
/** Past this, a note that cannot roll (open threads alone are over half of it) is logged stuck, for an alert. */
export const FORCE_CHARS = 512 * 1024;
/** A skipped roll is logged once each time the block crosses another step of this many characters. */
export const LOG_STEP_CHARS = 16 * 1024;
/** Archive copies a reply to a rolled thread reads back through, at most. */
export const MAX_CHAIN = 12;

const BACK_LINK = /^Earlier mail in this note: (archive\/\S+\.md)\.$/m;
export const backLinkLine = (archivePath) => `Earlier mail in this note: ${archivePath}.`;

/** Whether rollover is on for the store's workspace. */
export function rolloverOn(store) {
  const said = typeof store?.env?.MAIL_ROLLOVER === "string" ? store.env.MAIL_ROLLOVER.trim() : "";
  if (said === "") return false;
  if (said === "*") return true;
  const workspace = store?.workspaceId ?? store?.actor?.workspaceId ?? null;
  return workspace !== null && said.split(",").map((each) => each.trim()).includes(workspace);
}

/** The archive copy a note's text rolls to: named from its newest mail line, which no other roll of it shares. */
export function archiveNameFor(path, text, now, root = archiveRootFor(now)) {
  const { events } = parseMail(text);
  const newest = events.reduce((best, event) => (best === null || event.at > best ? event.at : best), null);
  const stamp = (newest ?? new Date(now).toISOString()).replace(/[-:]/g, "").replace(/\.(\d{3})Z$/, "$1Z");
  return `${root}${path.replace(/\.md$/, "")}--${stamp}.md`;
}

/** The archive copy the note's back link names, or null. Only the words above its mail block are read. */
export function backLinkOf(text) {
  const { block } = parseMail(text);
  if (block === null) return null;
  return BACK_LINK.exec(text.slice(0, block.start))?.[1] ?? null;
}

/** `text` with its back link naming `archivePath`: the old link replaced, or a new one just above the mail block. */
export function withBackLink(text, archivePath) {
  const { block } = parseMail(text);
  if (block === null) return text;
  const above = text.slice(0, block.start);
  const line = backLinkLine(archivePath);
  if (BACK_LINK.test(above)) return above.replace(BACK_LINK, line) + text.slice(block.start);
  const lead = above === "" || above.endsWith("\n\n") ? "" : above.endsWith("\n") ? "\n" : "\n\n";
  return `${above}${lead}${line}\n\n${text.slice(block.start)}`;
}

/**
 * Whether `text` rolls now, and to what. Answers `{ roll: false, log? }` or `{ roll: true, archivePath, text, chars,
 * kept, forced }`. `added` is the characters the post that led here added, for logging a skip only at each step.
 */
export function rollPlan(path, text, { now, added = 0 }) {
  if (!isAgentMailNote(path)) return { roll: false };
  const { block, events } = parseMail(text);
  if (block === null) return { roll: false };
  const chars = block.bodyEnd - block.bodyStart;
  if (chars <= ROLL_CHARS && events.length <= ROLL_EVENTS) return { roll: false };
  const archivePath = archiveNameFor(path, text, now);
  const plan = planArchive(text, { archivePath, now, linkOpeners: false });
  const crossed = Math.floor(chars / LOG_STEP_CHARS) !== Math.floor(Math.max(0, chars - added) / LOG_STEP_CHARS);
  const skip = (event, why) => ({ roll: false, ...(crossed || added === 0 ? { log: { event, why, chars, events: events.length } } : {}) });
  if (plan.skip) return skip("mail_rollover_skipped", plan.skip);
  if (plan.mismatch) return skip("mail_rollover_skipped", "mismatch");
  const next = withBackLink(plan.text, archivePath);
  const kept = parseMail(next).block;
  const keptChars = kept === null ? 0 : kept.bodyEnd - kept.bodyStart;
  // Open threads alone over half the cap: a roll still runs when it at least halves the block, so rolls stay rarer than
  // posts however large the open threads (2026-12-14: one note of 963,750 characters held 187,906 in its open threads).
  const forced = keptChars > KEEP_CHARS && keptChars * 2 <= chars;
  if (keptChars > KEEP_CHARS && !forced) {
    const stuck = chars > FORCE_CHARS;
    return { ...skip(stuck ? "mail_rollover_stuck" : "mail_rollover_skipped", "open threads alone are over half the cap"), kept: keptChars };
  }
  return { roll: true, archivePath, text: next, chars, kept: keptChars, forced };
}

const firstDifference = (a, b) => {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i += 1) if (a[i] !== b[i]) return i;
  return a.length === b.length ? -1 : length;
};

/** One line for the logs: sizes and names only, never a note's words. */
function log(store, event, fields) {
  console.log(JSON.stringify({ event, workspace: store?.workspaceId ?? null, ...fields }));
}

/**
 * Roll `path` if it is over the cap, once. `deps` reads (`{text, etag, visibility}`, `{missing}` or `{error}`) and
 * writes (`toolWriteNote` with `mailOwn`) as `tools/mailArchive.js` does. Never throws; answers what it did:
 * `{ rolled: archivePath }`, `{ skipped }` or `{ orphan: archivePath }`.
 */
export async function rollOver(store, scope, rules, overrides, { path, added = 0, now = Date.now() }, deps) {
  try {
    const live = await deps.read(store, scope, rules, overrides, path);
    if (live.missing || live.error) return { skipped: "unread" };
    const plan = rollPlan(path, live.text, { now, added });
    if (plan.log) log(store, plan.log.event, { why: plan.log.why, chars: plan.log.chars, events: plan.log.events, kept: plan.kept ?? null });
    if (!plan.roll) return { skipped: "under cap or held" };
    const there = await deps.read(store, scope, rules, overrides, plan.archivePath);
    if (there.error) return { skipped: "copy unread" };
    if (there.text !== undefined && there.text !== live.text) {
      log(store, "mail_rollover_skipped", { why: "a different copy has this name", chars: plan.chars });
      return { skipped: "name taken" };
    }
    if (there.text === undefined) {
      const visibility = live.visibility === "team" ? "team" : "private";
      const put = await deps.write(store, scope, rules, overrides, {
        path: plan.archivePath,
        content: live.text,
        visibility,
        ...(visibility === "team" ? { confirm_team_publish: true } : {}),
        summary: "rolled this mail note's history over",
      });
      if (put?.isError) {
        log(store, "mail_rollover_skipped", { why: "copy not written", chars: plan.chars });
        return { skipped: "copy not written" };
      }
      const back = await deps.read(store, scope, rules, overrides, plan.archivePath);
      if (back.text !== live.text) {
        const got = typeof back.text === "string" ? back.text : "";
        log(store, "mail_rollover_readback_differs", { expected_chars: live.text.length, got_chars: got.length, first_difference: firstDifference(live.text, got) });
        return { skipped: "copy read back differently" };
      }
    }
    const written = await deps.write(store, scope, rules, overrides, { path, content: plan.text, expected_etag: live.etag, summary: "rolled mail over: closed threads to the archive copy, open ones carried" });
    if (written?.isError) {
      log(store, "mail_rollover_orphan", { chars: plan.chars, archive_chars: live.text.length });
      return { orphan: plan.archivePath };
    }
    log(store, "mail_rollover", { chars: plan.chars, kept: plan.kept, forced: plan.forced });
    return { rolled: plan.archivePath };
  } catch {
    // A post already landed; its rollover is never a reason to fail it. The next post over the cap tries again.
    return { skipped: "failed" };
  }
}

/**
 * The opener of the thread `replyTo` names, from the archive copies the live note's back link chains to, newest first,
 * at most `MAX_CHAIN`: `{ line, archivePath }` (the opener exactly as written), or `{ read }`, the copies read.
 */
export async function openerInChain(store, scope, rules, overrides, text, replyTo, deps, rootOf) {
  const read = [];
  let next = backLinkOf(text);
  while (next !== null && read.length < MAX_CHAIN && !read.includes(next)) {
    read.push(next);
    const copy = await deps.read(store, scope, rules, overrides, next);
    if (copy.missing || copy.error || typeof copy.text !== "string") break;
    const { events } = parseMail(copy.text);
    const root = rootOf(events, replyTo);
    if (root !== null) {
      const opener = events.find((event) => event.kind === "mail" && event.at === root && event.replyTo === null);
      if (opener) return { line: copy.text.slice(opener.start, opener.end), archivePath: next };
    }
    next = backLinkOf(copy.text);
  }
  return { read };
}

/** `text` with `line` (an opener from an archive copy, as written) at the end of its mail block. */
export function withOpenerCarried(text, line) {
  const { block } = parseMail(text);
  if (block === null) return text;
  const before = text.slice(block.bodyStart, block.bodyEnd);
  const piece = line.endsWith("\n") ? line : `${line}\n`;
  const insert = before === "" || before.endsWith("\n") ? piece : `\n${piece}`;
  return text.slice(0, block.bodyEnd) + insert + text.slice(block.bodyEnd);
}
