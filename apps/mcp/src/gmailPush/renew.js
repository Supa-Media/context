/**
 * The daily cron: renews Gmail watches before they run out. Convex mints the
 * Google token and calls Gmail itself; this only asks which connections to
 * renew and records each renewal in its mailbox object.
 *
 * Push off (`config.js`) means no control-plane call at all. A failed renewal is
 * logged and skipped; the next day's run tries it again.
 */
import { createControlPlane } from "../controlPlane.js";
import { gmailPushConfig } from "./config.js";
import { mailboxFor } from "./mailbox.js";

/** Renew a watch once it is this close to running out (Gmail's watches last about a week). */
export const RENEW_BEFORE_MS = 2 * 24 * 60 * 60 * 1000;
const MAX_MAILBOXES = 50;

const log = (fields) => console.log(JSON.stringify({ event: "gmail_push_renew", ...fields }));

function dueFor(state, connectionId, now) {
  if (state.connectionId !== connectionId) return true;
  if (state.watchExpiresAt === null) return true;
  return state.watchExpiresAt - now < RENEW_BEFORE_MS;
}

/**
 * `{ renewed, skipped }`: how many watches were renewed and how many were not
 * yet due. `deps` lets tests inject `now`, `controlPlane` and `mailbox(key)`.
 * Logs one line per run with counts only: no address, no connection id.
 */
export async function renewGmailWatches(env, deps = {}) {
  const config = gmailPushConfig(env);
  if (config === null) {
    log({ outcome: "unconfigured" });
    return { renewed: 0, skipped: 0 };
  }
  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  const mailbox = deps.mailbox ?? ((key) => mailboxFor(env, key));
  const now = deps.now ?? Date.now();

  const mailboxes = (await controlPlane.gmailPushMailboxes()).slice(0, MAX_MAILBOXES);
  let renewed = 0;
  let skipped = 0;
  let failed = 0;
  const why = {};
  // One at a time: each renewal is a Google call made on the owner's behalf.
  for (const { connectionId, mailboxKey } of mailboxes) {
    try {
      const box = mailbox(mailboxKey);
      const state = await box.state();
      if (!dueFor(state, connectionId, now)) {
        skipped += 1;
        continue;
      }
      const answer = await controlPlane.gmailPushRenew(connectionId, config.topic);
      if (answer?.ok === true && Number.isFinite(answer.expiresAt)) {
        await box.watched({ connectionId, expiresAt: answer.expiresAt });
        renewed += 1;
      } else {
        failed += 1;
        const reason = String(answer?.why ?? "unavailable").slice(0, 80);
        why[reason] = (why[reason] ?? 0) + 1;
      }
    } catch (error) {
      failed += 1;
      const reason = `error_${String(error?.name ?? "Error").slice(0, 64)}`;
      why[reason] = (why[reason] ?? 0) + 1;
    }
  }
  log({ outcome: "run", mailboxes: mailboxes.length, renewed, skipped, failed, why });
  return { renewed, skipped };
}
