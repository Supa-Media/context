/**
 * The comment email digest, sent (projects/doc-collaboration, part 1d). The workspace object's alarm asks `wake()` when
 * it is next owed and calls `run()` then; each person with the digest on (`commentEmail.js`) gets the email
 * `emailDue` says, or nothing.
 *
 * What one email holds is that person's "comments for you" list (`commentInbox.js`), filtered to the unread, re-read
 * **at send time, at their own clearance** (`commentReach.js` `personSees`): a note they can no longer open is left out
 * entirely, so its name, its quoted words and the comment never reach the email, and an item they read in the app or
 * answered is left out too. Each item links to the note, opened at the comment's highlight; nobody replies by email.
 * The footer carries the two signed one-tap links (`commentEmailLinks.js`).
 *
 * The subject is stable, so a mail client threads the emails: "N comments on <note>" or "N comments on M notes".
 *
 * The object composes the email and the control plane sends it (`/gateway/comments/email`, through Resend as every
 * other email is): the control plane finds the address on the account, checks the person is still a member here, and
 * keeps none of the words.
 *
 * **One email, even when the answer is lost.** Each email carries a key made from its person, its kind and its items
 * (`emailKey`), which Resend keeps for a day: a send that timed out after Resend took it is retried with the same
 * items, so the same key, and Resend answers with the first email instead of sending a second. A person the control
 * plane will not mail (`no_recipient`: not a member, no verified address) has the digest switched off rather than
 * retried every half hour for ever.
 */

import { commentInbox } from "./commentInbox.js";
import { localTime, emailDue, zoneOrNull } from "./commentEmail.js";
import { emailLinkUrl, signEmailLink } from "./commentEmailLinks.js";
import fileKinds from "../../../../packages/shared/src/fileKinds.cjs";

const { withoutTextExtension } = fileKinds;

/** Items one email lists at most; the rest are counted. */
export const MAX_EMAILED = 40;
const WORDS = 240;

const titleOf = (path) => {
  const base = String(path).split("/").pop() ?? String(path);
  return withoutTextExtension(base) || base;
};
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const oneLine = (words) => {
  const flat = String(words ?? "").replace(/\s+/g, " ").trim();
  return flat.length > WORDS ? `${flat.slice(0, WORDS)}…` : flat;
};

/** "N comments on <note>" or "N comments on M notes": counted the same way however the items are ordered. */
export function emailSubject(items) {
  const notes = new Set(items.map((item) => item.noteId));
  if (notes.size === 1) return `${plural(items.length, "comment")} on ${titleOf(items[0].path)}`;
  return `${plural(items.length, "comment")} on ${notes.size} notes`;
}

/**
 * The key one email is sent under: the same person, kind, day (for a roundup) and items always give the same key, and
 * any other email a different one. Only ids and times go in, never words.
 */
export async function emailKey(workspaceId, userId, kind, day, items) {
  const parts = items.map((item) => `${item.noteId}|${item.thread}|${item.at}`).sort();
  const bytes = new TextEncoder().encode(JSON.stringify([workspaceId, userId, kind, kind === "roundup" ? day : null, parts]));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return `comment-email/${Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** The link that opens a note at one comment's highlight in the app. */
export function noteLink(appOrigin, slug, path, thread) {
  const url = new URL(slug ? `/console/@${encodeURIComponent(slug)}` : "/console", appOrigin);
  url.searchParams.set("note", path);
  url.searchParams.set("comment", thread);
  return url.toString();
}

/**
 * @param {{rows: any, objects: any, members?: any}} store
 * @param {{email: ReturnType<import("./commentEmail.js").commentEmailRows>, pings: any, sees: (userId: string, path: string) => boolean|null,
 *   send: (userId: string, mail: {subject: string, text: string, unsubscribe: string, idempotencyKey: string}) => Promise<{ok: boolean, timeZone?: string, reason?: string}|null>,
 *   secret: string, gatewayOrigin: string|null, appOrigin: string|null, slug: () => string|null, now?: () => number}} deps
 */
export function commentEmailWatch(store, { email, pings, sees, send, zoneOf = null, secret, gatewayOrigin, appOrigin, slug, now = Date.now }) {
  // Without the two origins there is no link to put in an email, so none is sent.
  const configured = typeof gatewayOrigin === "string" && gatewayOrigin !== "" && typeof appOrigin === "string" && appOrigin !== "" && typeof secret === "string" && secret !== "";

  /** A person's unread items they may still open, each marked whether it was mailed already. */
  function unreadFor(userId, at) {
    const whos = pings.handlesOf(userId);
    if (whos.length === 0) return [];
    const { items } = commentInbox(store, pings, whos, (row) => sees(userId, row.path) === true, { filter: "unread", now: at });
    const unread = [];
    for (const item of items) {
      if (item.resolved) continue;
      const marks = email.marksOf(userId, item.noteId, item.thread);
      if (item.at <= marks.readTo) continue;
      unread.push({ ...item, mailed: item.at <= marks.mailedTo });
    }
    return unread;
  }

  /**
   * A person who set no zone here, with something unread: their account's zone is asked before anything is decided,
   * so the quiet hours are theirs from the first email. Not again while a failed ask waits its retry.
   */
  const zoneOwed = (person, at) => person.tz == null && typeof zoneOf === "function" && !(person.retry_at != null && person.retry_at > at) && unreadFor(person.user_id, at).length > 0;

  async function compose(userId, kind, unread, at, zone) {
    const day = localTime(at, zone).day;
    const chosen = kind === "roundup" ? unread.filter((item) => !item.mailed || localTime(item.at, zone).day === day) : unread.filter((item) => !item.mailed);
    if (chosen.length === 0) return null;
    const workspaceId = store.rows.workspaceId();
    const off = await signEmailLink(secret, { w: workspaceId, u: userId, a: "off" });
    if (off === null) return null;
    const offUrl = emailLinkUrl(gatewayOrigin, off);
    const byNote = new Map();
    for (const item of chosen) byNote.set(item.noteId, [...(byNote.get(item.noteId) ?? []), item]);
    const lines = [kind === "roundup" ? "Today's comments still waiting for you:" : "New comments for you:", ""];
    let listed = 0;
    for (const [, items] of byNote) {
      if (listed >= MAX_EMAILED) break;
      lines.push(titleOf(items[0].path));
      for (const item of items) {
        if (listed >= MAX_EMAILED) break;
        listed += 1;
        const mute = await signEmailLink(secret, { w: workspaceId, u: userId, a: "mute", n: item.noteId, t: item.thread });
        lines.push(`  ${item.from ?? "Someone"}${item.quote ? ` on "${oneLine(item.quote)}"` : ""}: ${oneLine(item.text)}`);
        lines.push(`  Open: ${noteLink(appOrigin, slug(), item.path, item.thread)}`);
        if (mute !== null) lines.push(`  Mute this thread: ${emailLinkUrl(gatewayOrigin, mute)}`);
        lines.push("");
      }
    }
    if (chosen.length > listed) lines.push(`And ${chosen.length - listed} more in the app.`, "");
    lines.push("--", "Reply in the note. Replies to this email are not read.", `Turn off comment emails: ${offUrl}`);
    const idempotencyKey = await emailKey(workspaceId, userId, kind, day, chosen);
    return { items: chosen, mail: { subject: emailSubject(chosen), text: lines.join("\n"), unsubscribe: offUrl, idempotencyKey } };
  }

  return {
    /** When the alarm should next run for the digest, or null. */
    wake() {
      if (!configured) return null;
      const at = now();
      let soonest = null;
      for (const person of email.subscribers()) {
        const due = emailDue(person, unreadFor(person.user_id, at), at);
        const when = due.send !== null || zoneOwed(person, at) ? at : due.wake;
        if (when !== null && (soonest === null || when < soonest)) soonest = when;
      }
      return soonest;
    },
    /** Send every email owed now. Resolves how many went. */
    async run() {
      if (!configured) return 0;
      let sent = 0;
      for (let person of email.subscribers()) {
        if (zoneOwed(person, now())) {
          let zone = null;
          try {
            zone = await zoneOf(person.user_id);
          } catch {
            zone = null;
          }
          // No answer: tried again after the retry wait, and the default zone stands for this pass.
          if (zoneOrNull(zone) === null) email.failed(person.user_id);
          else email.learnZone(person.user_id, zone);
          person = { ...(email.person(person.user_id) ?? person), enabled: true };
          if (person.tz == null) person = { ...person, retry_at: null };
        }
        const at = now();
        const unread = unreadFor(person.user_id, at);
        const due = emailDue(person, unread, at);
        if (due.send === null) continue;
        const zone = person.tz ?? undefined;
        const composed = await compose(person.user_id, due.send, unread, at, zone);
        if (composed === null) {
          // A roundup with nothing left to say still counts as the day's: it is not tried again tonight.
          if (due.send === "roundup") email.sent(person.user_id, { roundupDay: localTime(at, zone).day });
          continue;
        }
        let result = null;
        try {
          result = await send(person.user_id, composed.mail);
        } catch {
          result = null;
        }
        if (result?.ok !== true) {
          // Nobody the control plane will mail: off, not retried every half hour. Turning it on again starts over.
          if (result?.reason === "no_recipient") email.set(person.user_id, { enabled: false });
          else email.failed(person.user_id);
          continue;
        }
        for (const item of composed.items) email.mailed(person.user_id, item.noteId, item.thread, item.at);
        email.sent(person.user_id, due.send === "roundup" ? { roundupDay: localTime(at, zone).day } : {});
        if (typeof result.timeZone === "string") email.learnZone(person.user_id, result.timeZone);
        sent += 1;
      }
      return sent;
    },
  };
}
