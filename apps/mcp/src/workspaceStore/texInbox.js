/**
 * Tex's own inbox for a position it holds (SUPA-367, approved by Dev2, 2026-12-24;
 * `docs/decisions/identity-and-access/tex-as-assistant.md`). Mail to that position is Tex's to work and still owed by the
 * person above it, so it is out of their Mail until Tex passes it on, or leaves it for `TEX_MAIL_DUE_MS`.
 *
 * It is one obligation, as a bot assistant's is: owed by the person's account, handled by `tex`. Handing it back makes it
 * the person's alone (`via: "returned"`), and a thread handed back once stays theirs, so it never comes and goes. An ask
 * for approval goes straight to the person: Tex can't answer one as them.
 *
 * Tex is told that one arrived, by the person's account id and nothing of the ask (`asksWaiting` in Tex's own Worker), and
 * reads it from their list as them. A call that is lost costs time only: their next check-in finds it, or it is handed back.
 *
 * `CONTEXT_TEX_INBOX` ("on", or a list of workspace names, under `CONTEXT_ORG_CORE`) turns it on. It is read each time, so
 * turned off, everything open is on the person's page again at once.
 */

import { orgCoreOn } from "../organization/orgCore.js";

/** The name Tex signs mail with. Only Tex's own clients may (`texClients.cjs` `MAIL_ROSTER_NAMES`). */
export const TEX = "tex";
/** Mail Tex leaves this long goes to the person. */
export const TEX_MAIL_DUE_MS = 2 * 60 * 60 * 1000;

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);
const switches = new WeakMap();

/** Whether Tex works its own positions' mail in the workspace named `slug`. */
export const texInboxOn = (env, slug) => orgCoreOn(env, slug) && orgCoreOn({ CONTEXT_ORG_CORE: env?.CONTEXT_TEX_INBOX }, slug);
/** Says how to read the switch for one object's SQL, and how to wake a person's Tex (the workspace object, from its env; a test, by hand). */
export const setTexInbox = (sql, read, wake = () => {}) => void switches.set(sql, { read, wake });
export const texInboxIn = (sql) => switches.get(sql)?.read() === true;
/** Tells the Tex of `account` that it has mail. */
export const wakeTexInbox = (sql, account) => void switches.get(sql)?.wake(account);

/** The wake over the binding to Tex's Worker, behind the save (`defer`); logs what came of it and never throws. */
export const texWake = (env, defer) => (userId) => {
  const texting = env?.TEXTING;
  if (typeof texting?.asksWaiting !== "function") return;
  defer(
    Promise.resolve()
      .then(() => texting.asksWaiting({ userId }))
      .then((answer) => (answer?.taken === true ? "taken" : "not_taken"), () => "failed")
      .then((outcome) => console.log(JSON.stringify({ event: "tex_inbox_wake", outcome }))),
  );
};

/** Hand the ask `ob-<row>` to the person where Tex has it. `owed` is the object's `obligations`. */
export function passOnAsk(store, owed, ask, now) {
  const ref = /^ob-([1-9]\d{0,15})$/.exec(ask);
  const row = ref && all(store.sql.exec("SELECT * FROM ws_obligations WHERE rowid = ? AND handled_by = ? AND receipt IS NULL", Number(ref[1]), TEX))[0];
  if (row && owed.passOn(row.id, now)) tellHandedBack(store, [row]);
}

/** Tell the open Mail pages, and the person's phone, that these asks are theirs now: no line was written, so no save says so. */
export function tellHandedBack(store, rows) {
  const changes = store.mailRows?.changes;
  if (!changes || rows.length === 0) return;
  for (const row of rows) {
    if (row.source !== "mail") continue;
    const thread = all(store.sql.exec("SELECT id, chat, last_at FROM ws_mail_threads WHERE id = ?", `${row.note_id}:${row.thread}`))[0];
    if (thread) changes.changed({ note_id: row.note_id, chat: thread.chat, threads: [thread.id], at: thread.last_at, what: "state" });
  }
  changes.changed({ what: "asks" });
  try {
    store.phoneAlerts?.handedOver(rows);
  } catch (error) {
    // The ask is handed over already: an alert that can't be queued never undoes that.
    console.log(JSON.stringify({ event: "phone_alert_not_queued", reason: String(error?.name ?? "Error") }));
  }
}
