// The comment email digest (projects/doc-collaboration, part 1d): opt-in, at most one email per 4 hours plus an
// end-of-day roundup, nothing 9 PM to 8 AM in the person's zone, only unread items, never what was read, never a quote
// from a note the person can no longer open, and signed one-tap links. The clock rules run against `emailDue`; the rest
// against a real workspace object (`WorkspaceStore`) with the control plane's send stood in. Fake values only.
//
// Sabotage: drop the `isQuiet` branch in `emailDue` → "quiet hours" fails; drop `person.last_sent + EMAIL_GAP_MS` →
// "the cap" fails; skip `item.at <= marks.readTo` in `commentEmailRun.js` → "read in the app" fails; pass `() => true`
// as `sees` in `unreadFor` → "a note the person can no longer open" fails; skip the `w` check in `verifyLink` →
// "a link signed for another workspace" fails; drop `idempotencyKey` from `compose`'s mail → "one comment, one email"
// fails; drop the `no_recipient` branch in `run` → "nobody the control plane will mail" fails.
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";
import { EMAIL_GAP_MS, EMAIL_RETRY_MS, emailDue, localTime, QUIET_UNTIL, ROUNDUP_MINUTE } from "../src/workspaceStore/commentEmail.js";
import { emailSubject } from "../src/workspaceStore/commentEmailRun.js";
import { commentEmailFor } from "../src/workspaceStore/commentEmailWire.js";
import { readEmailLink, signEmailLink } from "../src/workspaceStore/commentEmailLinks.js";
import { personSees } from "../src/workspaceStore/commentReach.js";
import { handleCommentEmailLink } from "../src/http/commentEmailLink.js";
import { handleComments } from "../src/http/commentsRoute.js";
import { objectFirstComments } from "../src/store/objectComments.js";
import { commentEmailSetting, readCommentsMark } from "../src/tools/notes/commentEmail.js";

let DatabaseSync = null;
try {
  ({ DatabaseSync } = await import("node:sqlite"));
} catch {
  DatabaseSync = null;
}
const skip = DatabaseSync === null ? "node:sqlite is not in this Node" : false;
const durableSqlite = skip ? null : (await import("./durableSqlite.mjs")).durableSqlite;

const ZONE = "America/Chicago";
const HOUR = 60 * 60 * 1000;
/** A moment whose local time in ZONE is `hh:mm` on 2026-06-10 (CDT, UTC-5). */
const at = (hh, mm = 0, day = 10) => Date.UTC(2026, 5, day, hh + 5, mm);
const on = { enabled: true, tz: ZONE, last_sent: null, roundup_day: null, retry_at: null };

test("opt-in off sends nothing, and never wakes for it", () => {
  const unread = [{ at: at(9), mailed: false }];
  assert.deepEqual(emailDue({ ...on, enabled: false }, unread, at(13)), { send: null, wake: null });
  assert.deepEqual(emailDue(null, unread, at(13)), { send: null, wake: null });
  assert.equal(emailDue(on, unread, at(13)).send, "digest");
});

test("the cap: at most one email per 4 hours, the next owed when the gap ends", () => {
  const sentAt = at(10);
  const due = emailDue({ ...on, last_sent: sentAt }, [{ at: at(11), mailed: false }], at(12));
  assert.equal(due.send, null);
  assert.equal(due.wake, sentAt + EMAIL_GAP_MS);
  assert.equal(emailDue({ ...on, last_sent: sentAt }, [{ at: at(11), mailed: false }], sentAt + EMAIL_GAP_MS).send, "digest");
  // Nothing new since the last email: nothing to send, whatever the gap.
  assert.equal(emailDue({ ...on, last_sent: at(6) }, [{ at: at(5), mailed: true }], at(12)).send, null);
});

test("quiet hours: nothing from 9 PM to 8 AM local, held for the morning", () => {
  const unread = [{ at: at(21, 30), mailed: false }];
  const night = emailDue(on, unread, at(22));
  assert.equal(night.send, null);
  assert.equal(night.wake, at(8, 0, 11));
  assert.deepEqual(localTime(night.wake, ZONE), { day: "2026-06-11", minute: QUIET_UNTIL });
  assert.equal(emailDue(on, unread, at(7, 59, 11)).send, null);
  assert.equal(emailDue(on, unread, at(8, 0, 11)).send, "digest");
  // A cap that ends inside quiet hours waits for the morning too (the day's roundup already went).
  const late = emailDue({ ...on, last_sent: at(19), roundup_day: "2026-06-10" }, [{ at: at(19, 30), mailed: false }], at(20));
  assert.equal(late.wake, at(8, 0, 11));
  // The same moment is daytime in another zone: the person's own zone decides.
  assert.equal(emailDue({ ...on, tz: "Asia/Tokyo" }, unread, at(22)).send, "digest");
});

test("the roundup: once at the end of the day, past the cap, for the day's still-unread items", () => {
  const mailedToday = [{ at: at(17), mailed: true }];
  const before = emailDue({ ...on, last_sent: at(18) }, mailedToday, at(19));
  assert.equal(before.send, null);
  assert.deepEqual(localTime(before.wake, ZONE), { day: "2026-06-10", minute: ROUNDUP_MINUTE });
  assert.equal(emailDue({ ...on, last_sent: at(18) }, mailedToday, at(20, 30)).send, "roundup");
  // Once a day: after it went, nothing until tomorrow.
  assert.equal(emailDue({ ...on, last_sent: at(20, 30), roundup_day: "2026-06-10" }, mailedToday, at(20, 45)).send, null);
  // Nothing unread from today, no roundup.
  assert.equal(emailDue({ ...on, last_sent: at(18) }, [{ at: at(9, 0, 9), mailed: true }], at(20, 40)).send, null);
});

test("the subject is stable: N comments on a note, or on M notes", () => {
  assert.equal(emailSubject([{ noteId: "a", path: "projects/Plan.md" }]), "1 comment on Plan");
  assert.equal(emailSubject([{ noteId: "a", path: "projects/Plan.md" }, { noteId: "a", path: "projects/Plan.md" }]), "2 comments on Plan");
  assert.equal(emailSubject([{ noteId: "a", path: "projects/Plan.md" }, { noteId: "b", path: "projects/Budget.md" }, { noteId: "b", path: "projects/Budget.md" }]), "3 comments on 2 notes");
});

test("a link is signed for one person and one workspace; anything else is refused", async () => {
  const token = await signEmailLink("fake-secret", { w: "ws_fake", u: "u_lee", a: "mute", n: "note-1", t: "abcd" });
  assert.deepEqual(await readEmailLink("fake-secret", token), { w: "ws_fake", u: "u_lee", a: "mute", n: "note-1", t: "abcd" });
  assert.equal(await readEmailLink("another-secret", token), null);
  const [body, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ w: "ws_other", u: "u_lee", a: "off" })).toString("base64url");
  assert.equal(await readEmailLink("fake-secret", `${forged}.${mac}`), null);
  assert.equal(await readEmailLink("fake-secret", `${body}.${mac}x`), null);
  // The route checks the token before it reaches any workspace, and a GET changes nothing.
  const env = { GATEWAY_SECRET: "fake-secret" };
  assert.equal((await handleCommentEmailLink(new Request(`https://gateway.example.test/comments/email?l=${forged}.${mac}`, { method: "POST" }), env)).status, 400);
  const shown = await handleCommentEmailLink(new Request(`https://gateway.example.test/comments/email?l=${encodeURIComponent(token)}`), env);
  assert.equal(shown.status, 200);
  assert.match(await shown.text(), /<form method="post"><button type="submit">Mute<\/button><\/form>/);
  assert.equal(shown.headers.get("referrer-policy"), "no-referrer");
});

const PLAN_ID = "0199a000-0000-7000-8000-0000000000f1";
const BUDGET_ID = "0199a000-0000-7000-8000-0000000000f2";
const ENV = { CONTROL_PLANE_URL: "https://control.example.test", GATEWAY_SECRET: "fake-secret", PUBLIC_ORIGIN: "https://gateway.example.test", APP_ORIGIN: "https://app.example.test" };

/** A zone whose local time is about 1 PM now, so the real clock the comments were stamped with is daytime there. */
function middayZone(now) {
  let offset = 13 - new Date(now).getUTCHours();
  if (offset > 14) offset -= 24;
  if (offset < -12) offset += 24;
  return offset === 0 ? "Etc/GMT" : offset > 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
}

/** A shared workspace's object: two team notes with a thread by @kim each, @lee a member, and the email stood in. */
async function world({ send = null } = {}) {
  const { WorkspaceStore } = await import("../src/workspaceStore.js");
  const { sql, transact } = durableSqlite();
  const waits = [];
  const state = {
    id: { toString: () => "object-comment-email" },
    storage: { sql, transactionSync: transact, sync: async () => {}, getAlarm: async () => null, setAlarm: async () => {} },
    waitUntil: (promise) => waits.push(promise),
    getWebSockets: () => [],
    acceptWebSocket() {},
    setWebSocketAutoResponse() {},
  };
  const object = new WorkspaceStore(state, ENV);
  const inner = object.ready();
  inner.rows.pinWorkspace("ws_fake");
  inner.rows.put([{ id: "folder-0", path: "projects", kind: "folder", at: 1 }]);
  inner.rows.putRules({ etag: "m.1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] }, "member");
  inner.rows.setHome("object");
  inner.rows.markBackfilled(1);
  inner.members.setMeta("identity", { slug: "team-fake", kind: "shared" });
  const call = async (op, body) =>
    await (await object.fetch(new Request(`https://tex-store.internal/${op}`, { method: "POST", headers: { "x-tex-call": encodeURIComponent(JSON.stringify({ op })) }, body: JSON.stringify({ workspaceId: "ws_fake", scope: "team", groups: [], audience: "member", ...body }) }))).json();
  const threads = {};
  for (const [path, noteId, words] of [["projects/Plan.md", PLAN_ID, "can you check the date?"], ["projects/Budget.md", BUDGET_ID, "is this the final number?"]]) {
    const outcome = comments.addThread("# Note\n\nThe launch is Monday.\n", { quote: "launch", author: "@kim", body: words, at: new Date().toISOString() });
    await call("ws.create", { path, noteId, key: `notes/${noteId}.md`, text: comments.applyChanges("# Note\n\nThe launch is Monday.\n", outcome.changes), tier: "team", at: 5 });
    threads[noteId] = outcome.id;
  }
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.allSettled(waits.splice(0));
  }
  // Who may open what, judged by the real permission check over rules the test can change, for member @lee.
  const rules = { folders: [{ prefix: "projects", visibility: "team" }], notes: [] };
  const judging = {
    rows: { home: () => "object", rules: () => rules },
    members: { home: () => "object", member: (id) => (id === "u_lee" ? { userId: "u_lee", role: "member", groups: [] } : null), groupTokens: () => new Set() },
    access: { judged: () => [] },
  };
  const clock = { now: Date.now() + 20 * 60 * 1000 };
  const zone = middayZone(clock.now);
  const sent = [];
  inner.commentEmail = commentEmailFor(inner, ENV, {
    arm: () => {},
    now: () => clock.now,
    send: send ?? (async (userId, mail) => (sent.push({ userId, ...mail }), { ok: true })),
    zoneOf: async () => zone,
    sees: (userId, path) => personSees(judging, userId, path),
  });
  const commentAt = Date.now() - 5 * 60 * 1000;
  const ping = (noteId) => inner.commentPings.ping({ who: "@lee", noteId, thread: threads[noteId], commentKey: `${threads[noteId]}|@kim|x`, from: "@kim", at: commentAt, reason: "mention" });
  const lee = { handle: "@lee", userId: "u_lee" };
  const client = { comments: async (action, fields) => await call(`ws.comments.${action}`, fields) };
  const objectComments = objectFirstComments({ client, home: "object", scope: "team", names: [], workspaceId: "ws_fake", userId: "u_lee" });
  const store = { objectComments, actor: { name: "@lee", userId: "u_lee", clientId: "mcp_client_fake" } };
  return { inner, call, sent, clock, rules, ping, lee, threads, store, zone };
}

test("opt-in off by default: the object sends nothing until the person turns it on", { skip }, async () => {
  const { inner, call, sent, ping, lee } = await world();
  ping(PLAN_ID);
  assert.deepEqual(await call("ws.comments.email", { reader: lee }), { served: true, ok: true, enabled: false, timeZone: null });
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(inner.commentEmail.wake(), null);
  assert.equal(sent.length, 0);
  // Turned on and then off again: still nothing.
  await call("ws.comments.email", { reader: lee, enabled: true });
  await call("ws.comments.email", { reader: lee, enabled: false });
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(sent.length, 0);
});

test("one email for the unread items, each linking to its highlight, with signed links; never the same item twice", { skip }, async () => {
  const { inner, call, sent, clock, ping, lee, threads, zone } = await world();
  ping(PLAN_ID);
  ping(BUDGET_ID);
  const turned = await call("ws.comments.email", { reader: lee, enabled: true });
  assert.equal(turned.enabled, true);
  assert.equal(await inner.commentEmail.runDue(), 1);
  assert.equal(sent.length, 1);
  const [mail] = sent;
  assert.equal(mail.userId, "u_lee");
  assert.equal(mail.subject, "2 comments on 2 notes");
  assert.match(mail.text, /@kim on "launch": can you check the date\?/);
  assert.match(mail.text, new RegExp(`Open: https://app\\.example\\.test/console/@team-fake\\?note=projects%2FPlan\\.md&comment=${threads[PLAN_ID]}`));
  assert.match(mail.text, /Replies to this email are not read\./);
  assert.match(mail.text, /Turn off comment emails: https:\/\/gateway\.example\.test\/comments\/email\?l=/);
  assert.ok(mail.unsubscribe.startsWith("https://gateway.example.test/comments/email?l="));
  // The zone was learned from the account before the first email.
  assert.equal(inner.commentEmail.rows.person("u_lee").tz, zone);

  // The same items are not mailed again, even after the cap.
  clock.now += EMAIL_GAP_MS + HOUR;
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(sent.length, 1);

  // The footer's mute link mutes that thread for this person; the off link turns the email off.
  const muteUrl = mail.text.match(/Mute this thread: (\S+)/)[1];
  const muteToken = decodeURIComponent(new URL(muteUrl).searchParams.get("l"));
  assert.deepEqual(await call("ws.comments.link", { token: muteToken }), { served: true, ok: true, action: "mute" });
  assert.equal(inner.commentPings.followsOf(PLAN_ID).muted.has(`@lee|${threads[PLAN_ID]}`), true);
  const offToken = decodeURIComponent(new URL(mail.unsubscribe).searchParams.get("l"));
  assert.deepEqual(await call("ws.comments.link", { token: offToken }), { served: true, ok: true, action: "off" });
  assert.equal(inner.commentEmail.rows.person("u_lee").enabled, 0);
  // A link signed for another workspace changes nothing here.
  const foreign = await signEmailLink("fake-secret", { w: "ws_other", u: "u_lee", a: "off" });
  assert.deepEqual(await call("ws.comments.link", { token: foreign }), { served: true, ok: false });
});

test("read in the app is never mailed", { skip }, async () => {
  const { inner, sent, ping, store, threads } = await world();
  ping(PLAN_ID);
  ping(BUDGET_ID);
  assert.match((await commentEmailSetting(store, { action: "email_on" })).content[0].text, /comment emails are on for you/);
  // The app's route marks one thread read when it is shown; the agent's `read` marks the other.
  const session = { actorClientId: "context_console", workspaceId: "ws_fake", actorUserId: "u_lee", workspaces: [{ kind: "personal", role: "owner", slug: "lee" }] };
  const request = new Request("https://gateway.example.test/@team-fake/files/comments", { method: "POST", body: JSON.stringify({ workspaceId: "ws_fake", filter: "mail", read: { path: "projects/Plan.md", thread: threads[PLAN_ID] } }) });
  const answer = await (await handleComments(request, store, session)).json();
  assert.equal(answer.served, true);
  assert.equal(answer.read, 1);
  await readCommentsMark(store, "projects/Budget.md", null);
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(sent.length, 0);
  // A new comment in a read thread is unread again, and only that one goes.
  inner.commentPings.ping({ who: "@lee", noteId: BUDGET_ID, thread: threads[BUDGET_ID], commentKey: `${threads[BUDGET_ID]}|@kim|y`, from: "@kim", at: Date.now(), reason: "mention" });
  assert.equal(await inner.commentEmail.runDue(), 1);
  assert.equal(sent[0].subject, "1 comment on Budget");
});

test("a note the person can no longer open is never quoted, re-checked at send", { skip }, async () => {
  const { inner, call, sent, ping, lee, rules, zone } = await world();
  ping(PLAN_ID);
  ping(BUDGET_ID);
  // Turned on through the object, with a zone where now is daytime.
  assert.equal((await call("ws.comments.email", { reader: lee, enabled: true, timeZone: zone })).timeZone, zone);
  // After the comments, Plan was made private: @lee is a member, not an owner.
  rules.notes.push({ path: "projects/Plan.md", visibility: "private" });
  assert.equal(await inner.commentEmail.runDue(), 1);
  const [mail] = sent;
  assert.equal(mail.subject, "1 comment on Budget");
  assert.doesNotMatch(mail.text, /Plan|can you check the date/);
});

test("one comment, one email: a send whose answer was lost is retried under the same key, and Resend sends it once", { skip }, async () => {
  // Resend stood in: it keeps each key, and a key it has seen answers with the first send instead of sending again.
  const delivered = [];
  const keys = new Map();
  let lose = true;
  const tries = [];
  const resend = async (userId, mail) => {
    tries.push(mail.idempotencyKey);
    if (mail.idempotencyKey === undefined || !keys.has(mail.idempotencyKey)) {
      delivered.push({ userId, ...mail });
      if (mail.idempotencyKey !== undefined) keys.set(mail.idempotencyKey, true);
    }
    // The first answer never arrives: the control plane outran the gateway's timeout after Resend took the email.
    if (lose) {
      lose = false;
      throw new Error("timeout");
    }
    return { ok: true };
  };
  const { inner, clock, ping, call, lee, threads } = await world({ send: resend });
  ping(PLAN_ID);
  await call("ws.comments.email", { reader: lee, enabled: true });
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(delivered.length, 1);
  assert.match(tries[0], /^comment-email\/[a-f0-9]{64}$/);
  // The retry, half an hour on, is the same email under the same key, and Resend sends nothing new.
  clock.now += EMAIL_RETRY_MS + 1000;
  assert.equal(await inner.commentEmail.runDue(), 1);
  assert.equal(tries.length, 2);
  assert.equal(tries[1], tries[0]);
  assert.equal(delivered.length, 1);
  // Marked mailed now: nothing more, even after the cap.
  clock.now += EMAIL_GAP_MS + HOUR;
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(delivered.length, 1);
  // A new comment is a different email, under a different key.
  inner.commentPings.ping({ who: "@lee", noteId: BUDGET_ID, thread: threads[BUDGET_ID], commentKey: `${threads[BUDGET_ID]}|@kim|z`, from: "@kim", at: clock.now - 20 * 60 * 1000, reason: "mention" });
  assert.equal(await inner.commentEmail.runDue(), 1);
  assert.equal(delivered.length, 2);
  assert.notEqual(delivered[1].idempotencyKey, delivered[0].idempotencyKey);
});

test("nobody the control plane will mail: the digest is switched off, not retried every half hour", { skip }, async () => {
  let tries = 0;
  const { inner, clock, ping, call, lee } = await world({ send: async () => (tries++, { ok: false, reason: "no_recipient" }) });
  ping(PLAN_ID);
  await call("ws.comments.email", { reader: lee, enabled: true });
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(tries, 1);
  assert.equal(inner.commentEmail.rows.person("u_lee").enabled, 0);
  assert.equal(inner.commentEmail.wake(), null);
  clock.now += EMAIL_RETRY_MS + 1000;
  assert.equal(await inner.commentEmail.runDue(), 0);
  assert.equal(tries, 1);
});
