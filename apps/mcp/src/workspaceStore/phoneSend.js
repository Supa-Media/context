/**
 * An alert sent to a person's phones, from their own object (SUPA-376). A workspace's object says who a message is for
 * and that they may open it (`phoneAlertWatch.js`); this object holds what only it knows: the person's phones, their
 * sign-ins, and whether they are still in that workspace.
 *
 * What leaves Context is the sender's name, a fixed line, a random id and, for a picture, a fixed endpoint with a
 * sealed key. The carrier can read nothing in the key, but whoever holds it can fetch that one picture for 15 minutes.
 * Never a message's words, a note's path or a workspace's name.
 *
 * Alerts go through Expo's push service, which passes them to Apple. This is the one call the Supa framework's
 * `sendPushNotification` makes, written here because the gateway takes no dependencies (`apps/mcp/package.json`).
 */

import { AccessRowRefused } from "./access.js";
import { phoneCode } from "./phoneIndex.js";

const SEND_URL = "https://exp.host/--/api/v2/push/send";
const RECEIPTS_URL = "https://exp.host/--/api/v2/push/getReceipts";
/** Apple's answer for a phone is ready about this long after a send. */
export const RECEIPT_AFTER_MS = 15 * 60 * 1000;
const MAX_RECEIPTS = 100;
const TIMEOUT_MS = 10_000;
const MAX_NAME = 80;
const REFUSALS = Object.freeze(["DeviceNotRegistered", "InvalidCredentials", "MessageRateExceeded", "MessageTooBig", "MismatchSenderId"]);

/** Whether alerts run at all here: `CONTEXT_PHONE_ALERTS = "on"`. Off, nothing is queued and nothing is sent. */
export const phoneAlertsOn = (env) => String(env?.CONTEXT_PHONE_ALERTS ?? "").trim().toLowerCase() === "on";

/**
 * Whether an alert also carries a bot's picture: `CONTEXT_ALERT_PICTURES = "on"`. Off until an app that draws one is
 * released and the privacy policy says a picture is sent.
 */
export const alertPicturesOn = (env) => String(env?.CONTEXT_ALERT_PICTURES ?? "").trim().toLowerCase() === "on";

const SAYS = Object.freeze({ ask: "Needs your answer", mention: "Mentioned you in a comment", reply: "Replied to your comment" });

/**
 * The words on a locked phone, as drawn (projects/phone-alerts/drawing.md, approved 2026-12-24). `count` is how many
 * messages the thread's one alert now speaks for. With no name to show, it says only that there is a message.
 */
export function wordsOf(kind, from, count = 1) {
  const name = typeof from === "string" ? from.replace(/[\p{Cc}\p{Cf}\s]+/gu, " ").trim().slice(0, MAX_NAME) : "";
  return name === "" ? { body: "You have a new message" } : { title: name, body: SAYS[kind] ?? (count > 1 ? `Sent you ${count} messages` : "Sent you a message") };
}

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

/**
 * @param {any} sql the person object's SQL
 * @param {{person: any, env: any, holder: (address: string) => Promise<string | null>, fetch?: typeof fetch}} deps
 *   `holder` is whose the phone is now (`phoneIndex.js`), as a personal workspace id.
 */
export function phoneSender(sql, { person, env, holder, fetch: send = (...args) => fetch(...args) }) {
  const { phones } = person;

  const ask = async (url, body) => {
    const response = await send(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(body),
      // Workers have no "error" here; a redirect comes back as itself, which is not a 200.
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (response.status === 200) return (await response.json())?.data ?? null;
    // Busy or down is worth another try; anything else would be refused again.
    const error = new Error("alert not taken");
    error.again = response.status === 429 || response.status >= 500;
    error.status = response.status;
    throw error;
  };

  /** Expo's own codes for an alert it or Apple refused; anything else is logged as `other`, never in Expo's words. */
  const refusalOf = (answer) => (answer?.status !== "error" ? null : REFUSALS.includes(answer?.details?.error) ? answer.details.error : "other");
  const logRefused = (at, codes) => {
    for (const code of new Set(codes)) if (code !== null && code !== "DeviceNotRegistered") console.log(JSON.stringify({ event: "phone_alert_refused", at, code, count: codes.filter((each) => each === code).length }));
  };
  const isDead = (answer) => answer?.status === "error" && answer?.details?.error === "DeviceNotRegistered";

  /** Apple's answers to earlier alerts: a phone it says is gone is dropped. Read at the next alert, so nothing wakes for it. */
  async function readReceipts(now) {
    phones.clear(now);
    const due = all(sql.exec(`SELECT ticket, address FROM phones_sent WHERE at <= ? ORDER BY at LIMIT ?`, now - RECEIPT_AFTER_MS, MAX_RECEIPTS));
    if (due.length === 0) return;
    let answers;
    try {
      answers = await ask(RECEIPTS_URL, { ids: due.map((row) => row.ticket) });
    } catch {
      return;
    }
    logRefused("receipt", due.map(({ ticket }) => refusalOf(answers?.[ticket])));
    for (const { ticket, address } of due) {
      const answer = answers?.[ticket];
      if (answer === undefined) continue;
      if (isDead(answer)) phones.drop(address);
      sql.exec(`DELETE FROM phones_sent WHERE ticket = ?`, ticket);
    }
  }

  return {
    /** `{sent, retry}`: how many phones it went to, and whether asking again could help. */
    async alert({ workspaceId, noteId, thread, kind, from = null, show = null, count = 1, seenAt = 0, personalWorkspaceId }, now = Date.now()) {
      const none = { sent: 0, retry: false };
      const wanted = () => phoneAlertsOn(env) && person.live("reach").some((row) => row.workspaceId === workspaceId && !row.pinned);
      const about = { workspaceId, noteId, thread, kind, seenAt };
      phones.alertFor(about, now);
      if (!wanted() || phones.addresses(now).length === 0) return none;
      await readReceipts(now);
      for (const address of phones.addresses(now)) {
        let whose;
        try {
          whose = await holder(address);
        } catch {
          return { sent: 0, retry: true };
        }
        if (whose !== personalWorkspaceId) phones.drop(address);
      }
      // Read again with nothing awaited before the send: a sign-out or the switch may have landed meanwhile.
      const to = wanted() ? phones.addresses(now) : [];
      if (to.length === 0) return none;
      const { id, quiet, unopened } = phones.alertFor(about, now);
      const total = unopened + (Number.isSafeInteger(count) && count > 0 ? count : 1);
      const words = wordsOf(kind, from, total);
      const sender = words.title && typeof show?.picture === "string" && show.picture && typeof show.key === "string" && show.key
        ? { picture: show.picture, key: show.key, as: "sender", name: words.title, thread: id }
        : null;
      const messages = to.map((address) => ({
        to: address, ...words,
        data: { alert: id, ...(sender ? { show: sender } : {}) },
        ...(sender ? { mutableContent: true } : {}),
        collapseId: id, priority: "high", ttl: 24 * 60 * 60, ...(quiet ? {} : { sound: "default" }),
      }));
      let tickets;
      try {
        phones.keepAlert(id, about, now);
        tickets = await ask(SEND_URL, messages);
      } catch (error) {
        console.log(JSON.stringify({ event: "phone_alert_failed", status: Number.isInteger(error?.status) ? error.status : 0 }));
        return { sent: 0, retry: error?.again !== false };
      }
      const refused = to.map((_, index) => refusalOf(Array.isArray(tickets) ? tickets[index] : null));
      logRefused("send", refused);
      let sent = 0;
      to.forEach((address, index) => {
        const ticket = Array.isArray(tickets) ? tickets[index] : null;
        if (isDead(ticket)) phones.drop(address);
        if (ticket?.status !== "ok") return;
        if (sent === 0) phones.alerted(id, total, now);
        sent += 1;
        if (typeof ticket.id === "string" && ticket.id.length <= 128) phones.sent(ticket.id, address, now);
      });
      // Too many at once is worth another try, unless a phone has it already: that one would sound twice.
      return { sent, retry: sent === 0 && refused.includes("MessageRateExceeded") };
    },
  };
}

/** A person's own calls about their phones and an alert's, as `personServe.js` hands them over. */
export async function servePhones(store, op, fields, now, ops) {
  const answer = await answerPhones(store, op, fields, now, ops);
  // What was just kept has a day it is deleted, whether or not another alert ever comes.
  if (op === ops.SAVE || op === ops.ALERT) store.armPhones?.();
  return answer;
}

/** One change to what names this person at a time, so one still on its way never lands after the account's deletion. */
function inTurn(store, work) {
  const mine = (store.phoneTurn ?? Promise.resolve()).then(work, work);
  store.phoneTurn = mine.catch(() => {});
  return mine;
}

/** The phone is this person's now, unless their sign-in ended meanwhile. */
async function takePhone(store, { tokenHash, address, personalWorkspaceId }, now) {
  const code = await phoneCode(address);
  await inTurn(store, async () => {
    if (!store.person.phones.signedIn(tokenHash, now)) return;
    store.person.phones.keepCode(code);
    await store.phoneIndex.set(code, personalWorkspaceId);
  });
}

/** The account is deleted: every code that still names it goes. One that fails stays listed, and the call is made again. */
async function forgetPerson(store, { personalWorkspaceId }) {
  const { phones } = store.person;
  await inTurn(store, async () => {
    for (const code of phones.codes()) {
      await store.phoneIndex.clear(code, personalWorkspaceId);
      phones.forgetCode(code);
    }
  });
}

async function answerPhones(store, op, fields, now, ops) {
  const { phones } = store.person;
  if (op === ops.SAVE) {
    if (!phones.signedIn(fields.tokenHash, now)) return { saved: false };
    // Checked as an address before it names an object.
    phones.state(fields, now);
    if (typeof store.phoneIndex?.set !== "function") throw new AccessRowRefused("alerts are not set up here");
    await takePhone(store, fields, now);
    return phones.save(fields, now);
  }
  if (op === ops.REMOVE || op === ops.STATE) {
    const answer = op === ops.REMOVE ? phones.remove(fields, now) : phones.state(fields, now);
    // Whoever is signed in on a phone has it, alerts on or not: the last person's sign-out may never have reached us, and
    // taking the phone is what ends their alerts there.
    if (answer.saved !== true && phones.signedIn(fields.tokenHash, now) && store.phoneIndex) await takePhone(store, fields, now);
    return answer;
  }
  if (op === ops.OPEN) return phones.open(fields, now);
  if (op === ops.SIGNED_OUT) {
    const answer = phones.signedOut(fields, now);
    if (fields.all === true) await forgetPerson(store, fields);
    return answer;
  }
  if (op === ops.ALERT) return store.phoneSender ? await store.phoneSender.alert(fields, now) : { sent: 0, retry: false };
  return null;
}
