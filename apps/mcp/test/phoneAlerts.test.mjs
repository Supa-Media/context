/**
 * Alerts on a person's phone (SUPA-376): which messages alert whom, every check between a message and a phone, and what
 * leaves Context. The workspace's object, each person's and the phones' index are the real ones (`phoneAlertsWorld.mjs`).
 *
 * ## Sabotage record
 *
 * Each was applied, run, seen to fail the named case, and reverted.
 *   phoneAlertWatch.js  drop `opens(path) !== true`          → "someone who can't open the note"
 *                       `members.member(id) !== null` is backed twice (the rules read a non-member as a guest, and `tell`
 *                       asks again), so dropping it alone fails nothing; "someone who left" holds the three together
 *                       drop the `mailSeen` filter           → "already read"
 *                       drop `found.delete` and `isMe`       → "their own message"
 *                       drop the parties check               → "a note many write in"
 *                       drop the `texOnly` check             → "mail to a position Tex holds"
 *                       drop its `passedTo`                  → "an ask for approval there"
 *   phoneSend.js        drop the flag from `wanted`          → "the switch off for one person"
 *                       drop the reach check from `wanted`   → "a person's own object says they left"
 *                       drop the holder check                → "a phone handed to somebody else"
 *                       read `to` before the holder check    → "signing out while an alert is on its way"
 *   personPhones.js     drop `phones_ended` from `signInOf`  → "a save on its way when they signed out"
 *                       drop the console client check        → "only the app"
 *                       drop the reach check in `open`       → "a tapped alert"
 *                       drop `ends` from `addresses`, or from `signInOf` → "a sign-in that ran out"
 *                       keep another sign-in's row in `state` → "her own new sign-in"
 *   phoneSend.js        take no address on `state`          → "somebody else signed in on the phone"
 *                       drop either refusal log, or the retry → "a refusal is logged"
 *   phoneAlertWatch.js  drop the catch around `judged`, or its end → "one message that can't be judged"
 *                       drop `LATE_MS`                     → "a message that waited an hour"
 *   phoneSend.js        drop `forgetPerson`, or `keepCode`   → "deleting the account"
 *                       forget a code before it is cleared  → "a code that couldn't be deleted"
 *                       set a code outside `inTurn`         → "a save on its way when the account is deleted"
 *   phoneIndex.js       clear whoever it names              → "deleting the account"
 *   personPhones.js     drop `EVERYONE` from `signInOf`     → "a save on its way when the account is deleted"
 *   commentTags.js      drop the `alert` call, or `writers`   → "a real comment"
 */
import test from "node:test";
import assert from "node:assert/strict";
import comments from "../../../packages/shared/src/comments.cjs";

let skip = false;
try {
  await import("node:sqlite");
} catch {
  skip = "node:sqlite is not in this Node";
}
const { DIRECT, NOW, hash, iso, noteOf, phone, world } = skip ? {} : await import("./phoneAlertsWorld.mjs");
const { phoneIndexClient } = skip ? {} : await import("../src/workspaceStore/phoneIndex.js");
const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const line = (from, to, text, { kind, minute = 0 } = {}) => `- ${iso(NOW + minute * 1000)} ${from} to ${to}${kind ? ` [${kind}]` : ""}: ${text}`;
const SECRET = "the budget is purple";

test("a message to a person by name reaches their phone after ten seconds, once, with no words from it", { skip }, async (t) => {
  const w = await world(t);
  assert.deepEqual(await w.withPhone("ada"), { saved: true });
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", SECRET)]));
  assert.equal((await w.later(9_000)).length, 0);
  const sent = await w.later(1_000);
  assert.equal(sent.length, 1);
  const [alert] = sent;
  assert.equal(alert.to, phone("ada"));
  assert.equal(alert.title, "atlas");
  assert.equal(alert.body, "Sent you a message");
  assert.equal(alert.sound, "default");
  assert.match(alert.data.alert, /^[0-9a-f]{32}$/);
  assert.equal(alert.collapseId, alert.data.alert);
  assert.deepEqual(Object.keys(alert).sort(), ["body", "collapseId", "data", "priority", "sound", "title", "to", "ttl"]);
  for (const secret of [SECRET, "purple", "pos-1", "inbox", DIRECT, "team"]) assert.equal(JSON.stringify(alert).includes(secret), false, secret);
  // Saved again with another line taken out of its words: the same message never alerts twice.
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", SECRET)], "Other words."));
  assert.equal((await w.later(60_000)).length, 1);
  assert.equal(w.logs.join("\n").includes("PushToken"), false);
});

test("which mail alerts, and which never does", { skip }, async (t) => {
  const cases = [
    ["to a position they hold", line("atlas", "role:pos-1", "hello"), 1],
    ["to several positions, theirs among them", line("atlas", "role:pos-3", "[also: role:pos-1] hello"), 1],
    ["to everyone in a two-way chat", line("atlas", "everyone", "hello"), 1],
    ["an on it", line("atlas", "ada", "on it", { kind: "ack" }), 0],
    ["between two bots, though she may read it", line("atlas", "role:pos-3", "hello"), 0],
    ["their own message", line("@ada", "role:pos-2", "hello"), 0],
    ["their own message to everyone", line("@ada", "everyone", "hello"), 0],
  ];
  for (const [what, said, count] of cases) {
    await t.test(what, async (each) => {
      const w = await world(each);
      await w.withPhone("ada");
      await w.write(DIRECT, PAIR, noteOf([said]));
      assert.equal((await w.later()).length, count);
    });
  }
});

test("mail to a position Tex holds for them is Tex's until it is theirs", { skip }, async (t) => {
  const TEXS = "inbox/mail/direct/pos-2--pos-4.md";
  const seats = [{ id: "pos-4", path: "inbox/seats/four.md", title: "Assistant", kind: "bot", actor: "tex", parent: "pos-1", aliases: [] }];
  const on = { CONTEXT_ORG_CORE: "on", CONTEXT_TEX_INBOX: "on" };
  const cases = [
    ["mail to a position Tex holds", on, line("atlas", "role:pos-4", "which one?", { kind: "ask" }), 0],
    ["a message to it that asks nothing", on, line("atlas", "role:pos-4", "all done", { kind: "note" }), 0],
    ["an ask for approval there", on, line("atlas", "role:pos-4", "[approval] may I send it?", { kind: "ask" }), 1],
    ["to it and to their own position", on, line("atlas", "role:pos-4", "[also: role:pos-1] hello", { kind: "ask" }), 1],
    ["with Tex's inbox off", { ...on, CONTEXT_TEX_INBOX: "off" }, line("atlas", "role:pos-4", "which one?", { kind: "ask" }), 1],
  ];
  for (const [what, vars, said, count] of cases) {
    await t.test(what, async (each) => {
      const w = await world(each, { vars, seats });
      await w.withPhone("ada");
      await w.write(DIRECT, TEXS, noteOf([said]));
      assert.equal((await w.later()).length, count);
    });
  }
});

test("a note many write in alerts nobody for a line to everyone", { skip }, async (t) => {
  const w = await world(t);
  for (const who of ["ada", "bo", "cy"]) await w.withPhone(who);
  await w.write(DIRECT, "projects/plan.md", noteOf([line("@bo", "everyone", "one"), line("@cy", "everyone", "two", { minute: 1 }), line("@ada", "everyone", "three", { minute: 2 })]));
  assert.equal((await w.later()).length, 0);
});

test("everyone in a group hears, but not who wrote, nor someone outside it", { skip }, async (t) => {
  const w = await world(t);
  for (const who of ["ada", "bo", "cy"]) await w.withPhone(who);
  await w.write(DIRECT, "projects/plan.md", noteOf([line("@bo", "everyone", "hello")]));
  w.store.sql.exec("UPDATE ws_mail_notes SET grouped = ? WHERE note_id = ?", JSON.stringify({ name: "Trip", members: ["@ada", "@bo", "atlas"] }), DIRECT);
  assert.deepEqual((await w.later()).map((each) => each.to), [phone("ada")]);
});

test("someone who can't open the note is never told, even when it names them", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("bo");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "bo", "hello")]));
  // Closed to them after it landed and before the alert.
  w.rules([{ path: PAIR, visibility: "private" }]);
  assert.equal((await w.later()).length, 0);
});

test("someone who left the workspace meanwhile is never told", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("bo");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "bo", "hello")]));
  w.leave("bo");
  assert.equal((await w.later()).length, 0);
});

test("a person's own object says they left, whatever the workspace's still holds", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("bo");
  await w.client("ws_bo").access.reach.remove(["workspace:ws_team"], 9);
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "bo", "hello")]));
  assert.equal((await w.later()).length, 0);
});

test("already read on another device: no alert", { skip }, async (t) => {
  const { mailSeen } = await import("../src/workspaceStore/mailRows/seen.js");
  const w = await world(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  const { thread } = w.store.sql.exec("SELECT thread FROM ws_mail_messages").toArray()[0];
  w.clock.now += 5_000;
  mailSeen(w.store.sql).mark("u_ada", thread, NOW + 4_000);
  assert.equal((await w.later(5_000)).length, 0);
});

test("an ask that waits on them says so; a second message counts, until they read it", { skip }, async (t) => {
  await t.test("ask", async (each) => {
    const w = await world(each);
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "role:pos-1", "which one?", { kind: "ask" })]));
    assert.deepEqual((await w.later()).map((sent) => sent.body), ["Needs your answer"]);
  });
  await t.test("an ask to several", async (each) => {
    const w = await world(each);
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "role:pos-3", "[also: role:pos-1] which one?", { kind: "ask" })]));
    assert.deepEqual((await w.later()).map((sent) => sent.body), ["Needs your answer"]);
  });
  await t.test("a line after an ask that still waits", async (each) => {
    const w = await world(each);
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "role:pos-1", "which one?", { kind: "ask" })]));
    await w.later();
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "role:pos-1", "which one?", { kind: "ask" }), `- ${iso(NOW + 11_000)} atlas to role:pos-1 [re ${iso(NOW)}]: more on it`]));
    assert.deepEqual((await w.later()).map((sent) => sent.body), ["Needs your answer", "Needs your answer"]);
  });
  await t.test("an ask of somebody else", async (each) => {
    const w = await world(each);
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "role:pos-3", "which one?", { kind: "ask" })]));
    assert.deepEqual(await w.later(), []);
  });
});

test("old mail that moves in or is saved again is no news", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello", { minute: -3600 })]));
  assert.equal((await w.later()).length, 0);
  assert.deepEqual(w.queued(), []);
});

test("several messages in one thread are one alert that updates, and only the first makes a sound", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  const first = line("atlas", "ada", "one");
  const next = (minute, text) => `- ${iso(NOW + minute * 1000)} atlas to ada [re ${iso(NOW)}]: ${text}`;
  await w.write(DIRECT, PAIR, noteOf([first, next(1, "two")]));
  assert.deepEqual((await w.later()).map((each) => each.body), ["Sent you 2 messages"]);
  await w.write(DIRECT, PAIR, noteOf([first, next(1, "two"), next(11, "three")]));
  const sent = await w.later();
  assert.equal(sent.length, 2);
  assert.equal(sent[1].body, "Sent you 3 messages");
  assert.equal(sent[1].collapseId, sent[0].collapseId);
  assert.equal("sound" in sent[1], false);
  const { mailSeen } = await import("../src/workspaceStore/mailRows/seen.js");
  mailSeen(w.store.sql).mark("u_ada", w.store.sql.exec("SELECT thread FROM ws_mail_messages").toArray()[0].thread, w.clock.now);
  w.clock.now += 1_000;
  await w.write(DIRECT, PAIR, noteOf([first, next(1, "two"), next(11, "three"), next(21, "four")]));
  const after = (await w.later())[2];
  assert.equal(after.sound, "default");
  assert.equal(after.body, "Sent you a message");
});

test("off, nothing is queued; the switch off for one person sends nothing to them", { skip }, async (t) => {
  await t.test("the workspace's switch", async (each) => {
    const w = await world(each, { on: false });
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
    assert.deepEqual(w.queued(), []);
    assert.equal((await w.later()).length, 0);
  });
  await t.test("the person's", async (each) => {
    const w = await world(each, { flags: [] });
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
    assert.equal((await w.later()).length, 0);
  });
});

test("signing out takes that phone away and leaves the other, and a save on its way when they signed out is refused", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada", "ada", "a1");
  await w.withPhone("ada", "adatwo", "a2");
  await w.client("ws_ada").access.phones.signedOut({ signIn: "s_ada" });
  assert.deepEqual(await w.save("ada", "ada", "a1"), { saved: false });
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  assert.deepEqual((await w.later()).map((each) => each.to), [phone("adatwo")]);
  await w.client("ws_ada").access.phones.signedOut({ all: true });
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
});

test("signing out while an alert is on its way stops it", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  const store = w.personStore("ada");
  const get = store.phoneIndex.get;
  store.phoneIndex.get = async (address) => {
    store.person.phones.signedOut({ signIn: "s_ada" });
    return await get(address);
  };
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  assert.equal((await w.later()).length, 0);
});

test("a phone handed to somebody else never shows the first person's alerts", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada", "shared", "a1");
  await w.withPhone("bo", "shared", "b1");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  assert.equal((await w.later()).length, 0);
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
  assert.deepEqual(w.personStore("bo").person.phones.addresses(), [phone("shared")]);
});

test("only the app, signed in, saves a phone", { skip }, async (t) => {
  const w = await world(t);
  await w.signIn("ada", { seed: "d1", session: "s_x", clientId: "claude-ai" });
  assert.deepEqual(await w.save("ada", "one", "d1"), { saved: false });
  await w.signIn("ada", { seed: "d2", session: "s_y", expiresAt: NOW - 1 });
  assert.deepEqual(await w.save("ada", "one", "d2"), { saved: false });
  await w.signIn("ada", { seed: "d3", session: null });
  assert.deepEqual(await w.save("ada", "one", "d3"), { saved: false });
  assert.deepEqual(await w.save("ada", "one", "99"), { saved: false });
  await w.signIn("ada", { seed: "a1", session: "s_z" });
  const { phones } = w.client("ws_ada").access;
  await assert.rejects(phones.save({ tokenHash: hash("a1"), address: "https://example.com/x", platform: "ios" }));
  await assert.rejects(phones.save({ tokenHash: hash("a1"), address: phone("one"), platform: "android" }));
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
});

test("turning off removes the phone, and the row's state follows it", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  const { phones } = w.client("ws_ada").access;
  const mine = { tokenHash: hash("a1"), address: phone("ada") };
  assert.deepEqual(await phones.state(mine), { saved: true });
  assert.deepEqual(await phones.remove(mine), { removed: true });
  assert.deepEqual(await phones.state(mine), { saved: false });
  // Another sign-in of hers on the same phone is not on until it is turned on there.
  await w.withPhone("ada");
  await w.signIn("ada", { seed: "a9", session: "s_new" });
  assert.deepEqual(await phones.state({ ...mine, tokenHash: hash("a9") }), { saved: false });
});

test("a phone Apple says is gone is dropped, from the send and from its later answer", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "one")]));
  await w.later();
  const [{ ticket }] = w.personStore("ada").sql.exec("SELECT ticket FROM phones_sent").toArray();
  w.expo.receipts[ticket] = { status: "error", details: { error: "DeviceNotRegistered" } };
  await w.withPhone("ada", "adatwo", "a2");
  w.clock.now += 16 * 60_000;
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "one"), line("atlas", "ada", "two", { minute: 16 * 60 + 5 })]));
  assert.deepEqual((await w.later()).slice(1).map((each) => each.to), [phone("adatwo")]);
  w.expo.answer = (body) => Response.json({ data: body.map(() => ({ status: "error", details: { error: "DeviceNotRegistered" } })) });
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "three", { minute: 16 * 60 + 20 })]));
  await w.later();
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
});

test("Expo down is tried again, a few times and no more", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  let asked = 0;
  w.expo.answer = () => ((asked += 1), new Response("busy", { status: 503 }));
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  await w.later();
  w.expo.answer = null;
  assert.equal((await w.later(30_000)).length, 1);
  assert.equal((await w.later(600_000)).length, 1);
  w.expo.answer = () => ((asked += 1), new Response("busy", { status: 503 }));
  asked = 0;
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "again", { minute: 645 })]));
  for (let index = 0; index < 8; index += 1) await w.later(300_000);
  assert.equal(asked, 4);
  assert.equal(w.logs.join("\n").includes("PushToken"), false);
});

test("a tapped alert opens its thread for its own person, and is the same nothing for anyone else", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  await w.withPhone("bo");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  const [{ data }] = await w.later();
  const { phones } = w.client("ws_ada").access;
  const { opens } = await phones.open({ tokenHash: hash("a1"), alert: data.alert });
  assert.equal(opens.workspaceId, "ws_team");
  assert.equal(opens.noteId, DIRECT);
  assert.match(opens.thread, new RegExp(`^${DIRECT}:t_`));
  assert.deepEqual(await w.client("ws_bo").access.phones.open({ tokenHash: hash("b1"), alert: data.alert }), { opens: null });
  assert.deepEqual(await phones.open({ tokenHash: hash("b1"), alert: data.alert }), { opens: null });
  assert.deepEqual(await phones.open({ tokenHash: hash("a1"), alert: "0".repeat(32) }), { opens: null });
  await w.client("ws_ada").access.reach.remove(["workspace:ws_team"], 9);
  assert.deepEqual(await phones.open({ tokenHash: hash("a1"), alert: data.alert }), { opens: null });
});

test("comments: a mention and a reply in a thread they wrote in alert, a comment on a note they only own does not", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("bo");
  const id = "0199c000-0000-7000-8000-0000000000b1";
  const alerts = w.store.phoneAlerts;
  const said = { who: "@bo", noteId: id, at: NOW };
  await w.write(id, "projects/plan.md", "# Plan\n");
  const comment = (thread, reason, wrote) => {
    w.store.commentPings.ping({ who: "@bo", noteId: id, thread, commentKey: `${thread}|@ada|x`, from: "@ada", at: NOW, reason });
    alerts.commented({ ...said, thread, reason, wrote });
  };
  comment("aaaa", "mention", false);
  comment("bbbb", "following", true);
  comment("cccc", "following", false);
  comment("dddd", "owner", false);
  comment("eeee", "subscribed", false);
  assert.deepEqual((await w.later()).map((each) => [each.title, each.body]).sort(), [["@ada", "Mentioned you in a comment"], ["@ada", "Replied to your comment"]]);
  comment("ffff", "mention", false);
  w.store.commentPings.answer("@bo", id, "ffff", NOW + 1);
  comment("gggg", "mention", false);
  w.rules([{ path: "projects/plan.md", visibility: "private" }]);
  assert.equal((await w.later()).length, 2);
});

test("somebody else signed in on the phone ends the first person's alerts, though the sign-out never reached us", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada", "shared", "a1");
  await w.signIn("bo", { seed: "b1", session: "s_bo" });
  // Bo turned nothing on: the app only asks how the phone stands, as it does when it opens.
  assert.deepEqual(await w.client("ws_bo").access.phones.state({ tokenHash: hash("b1"), address: phone("shared") }), { saved: false });
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  assert.equal((await w.later()).length, 0);
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
});

test("her own new sign-in on the phone ends what the last one left on", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada", "ada", "a1");
  await w.signIn("ada", { seed: "a9", session: "s_new" });
  assert.deepEqual(await w.client("ws_ada").access.phones.state({ tokenHash: hash("a9"), address: phone("ada") }), { saved: false });
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
  // A token that is nobody's changes nothing.
  await w.withPhone("ada", "ada", "a2");
  assert.deepEqual(await w.client("ws_ada").access.phones.state({ tokenHash: hash("77"), address: phone("ada") }), { saved: false });
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), [phone("ada")]);
});

test("a refusal is logged by its code alone, from the send and the receipt, and too many at once is tried again", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  const refuse = (error) => (body) => Response.json({ data: body.map(() => ({ status: "error", message: "words of Expo's", details: { error } })) });
  const refusals = () => w.logs.filter((each) => each.includes("phone_alert_refused")).map((each) => JSON.parse(each));
  w.expo.answer = refuse("InvalidCredentials");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "one")]));
  await w.later();
  assert.deepEqual(refusals(), [{ event: "phone_alert_refused", at: "send", code: "InvalidCredentials", count: 1 }]);
  w.expo.answer = refuse("MessageRateExceeded");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "two", { minute: 15 })]));
  await w.later();
  w.expo.answer = null;
  assert.equal((await w.later(30_000)).length, 1);
  assert.match(w.logs.find((each) => each.includes("phone_alert_sent")), /^\{"event":"phone_alert_sent","kind":"mail","phones":1,"ms":\d+\}$/);
  const [{ ticket }] = w.personStore("ada").sql.exec("SELECT ticket FROM phones_sent").toArray();
  w.expo.receipts[ticket] = { status: "error", details: { error: "something new" } };
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "three", { minute: 17 * 60 })]));
  await w.later(17 * 60_000);
  assert.deepEqual(refusals().map((each) => [each.at, each.code]), [["send", "InvalidCredentials"], ["send", "MessageRateExceeded"], ["receipt", "other"]]);
  for (const words of ["PushToken", "words of", "something new", "atlas"]) assert.equal(w.logs.join("\n").includes(words), false, words);
});

test("one message that can't be judged is given up on, and holds back no other", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "good")]));
  w.store.sql.exec("INSERT INTO ws_phone_alerts (ref, who, kind, note_id, thread, at, due) VALUES ('c:bad', '@bad', 'mention', 'x', 'x', ?, 1)", NOW);
  const itemsOf = w.store.commentPings.itemsOf;
  let judged = 0;
  w.store.commentPings.itemsOf = (names) => {
    if (names[0] !== "@bad") return itemsOf(names);
    judged += 1;
    throw new Error("bad row");
  };
  assert.equal((await w.later()).length, 1);
  for (let index = 0; index < 8; index += 1) await w.later(300_000);
  assert.equal(judged, 4);
  assert.equal(w.expo.sent.length, 1);
});

test("a message that waited an hour, as when the service was off, is no longer news", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  assert.equal((await w.later(61 * 60_000)).length, 0);
  assert.equal((await w.later(60_000)).length, 0);
});

test("a real comment that mentions them, and a real answer in their thread, alert", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("bo");
  const id = "0199c000-0000-7000-8000-0000000000b2";
  const path = "projects/plan.md";
  const other = "0199c000-0000-7000-8000-0000000000b3";
  const plan = "# Plan\n\nThe launch is Monday.\n";
  const made = (text, outcome) => (assert.equal(outcome.error, undefined), comments.applyChanges(text, outcome.changes));
  const when = () => iso(w.clock.now);
  await w.write(id, path, made(plan, comments.addThread(plan, { quote: "launch", author: "@ada", body: "@bo is this right?", at: when() })));
  assert.deepEqual((await w.later()).map((each) => each.body), ["Mentioned you in a comment"]);
  const asked = comments.addThread(plan, { quote: "Monday", author: "@bo", body: "I moved this.", at: when() });
  const mine = made(plan, asked);
  await w.write(other, "projects/dates.md", mine);
  assert.equal((await w.later()).length, 1);
  await w.write(other, "projects/dates.md", made(mine, comments.appendEvent(mine, { thread: asked.id, kind: "comment", author: "@ada", body: "Thanks.", at: when() })));
  assert.deepEqual((await w.later()).map((each) => each.body), ["Mentioned you in a comment", "Replied to your comment"]);
});

test("a sign-in that ran out ends its phone's alerts by itself, however lately the app was opened", { skip }, async (t) => {
  const w = await world(t);
  const day = 86_400_000;
  const ends = NOW + 30 * day;
  await w.withPhone("ada", "ada", "a1", ends);
  w.clock.now += 29 * day;
  // Opened again: a new token of the same sign-in, which still ends when it did.
  await w.withPhone("ada", "ada", "a2", ends);
  const mail = (minute) => w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello", { minute })]));
  await mail((29 * day) / 1000);
  assert.equal((await w.later()).length, 1);
  w.clock.now += day;
  await mail((30 * day) / 1000 + 10);
  assert.equal((await w.later()).length, 1);
  assert.deepEqual(w.personStore("ada").person.phones.addresses(), []);
  // Nor can a token of a sign-in that is over, or that never said when it ends, keep a phone.
  for (const over of [w.clock.now, null]) assert.deepEqual(await w.withPhone("ada", "late", "a3", over), { saved: false });
});

const keptOf = (w, who) => ["phones", "phones_sent"].flatMap((table) => w.personStore(who).sql.exec(`SELECT address FROM ${table}`).toArray().map((row) => `${table} ${row.address}`));

test("turning off, signing out, handing over and deleting the account each delete every copy of the address", { skip }, async (t) => {
  const ends = {
    "turned off": (w) => w.client("ws_ada").access.phones.remove({ tokenHash: hash("a1"), address: phone("ada") }),
    "signed out": (w) => w.client("ws_ada").access.phones.signedOut({ signIn: "s_ada" }),
    "the account deleted": (w) => w.client("ws_ada").access.phones.signedOut({ all: true }),
    "a new sign-in there": async (w) => {
      await w.signIn("ada", { seed: "a9", session: "s_new" });
      await w.client("ws_ada").access.phones.state({ tokenHash: hash("a9"), address: phone("ada") });
    },
  };
  for (const [name, end] of Object.entries(ends)) {
    const w = await world(t);
    await w.withPhone("ada");
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
    assert.equal((await w.later()).length, 1);
    assert.deepEqual(keptOf(w, "ada"), [`phones ${phone("ada")}`, `phones_sent ${phone("ada")}`]);
    await end(w);
    assert.deepEqual(keptOf(w, "ada"), [], name);
  }
});

/** The one-way codes that name a person, by phone, and those their own object still lists. */
const namedBy = async (w, name) => await phoneIndexClient(w.env).get(phone(name));
const listed = (w, who) => w.personStore(who).person.phones.codes();

test("deleting the account deletes each phone's one-way code that still names it, and no other", { skip }, async (t) => {
  const w = await world(t, { flags: ["ada", "bo"] });
  await w.withPhone("ada", "kept", "a1");
  await w.withPhone("ada", "taken", "a2");
  // Alerts are off for cy, who only signs in on a phone ada left.
  await w.signIn("cy", { seed: "c1", session: "s_cy" });
  await w.client("ws_cy").access.phones.remove({ tokenHash: hash("c1"), address: phone("left") });
  await w.withPhone("bo", "taken");
  // Turned off and signed out, the code stays, so the phone still can't get the last person's alerts.
  await w.client("ws_ada").access.phones.remove({ tokenHash: hash("a1"), address: phone("kept") });
  await w.client("ws_ada").access.phones.signedOut({ signIn: "s_kept" });
  assert.deepEqual([await namedBy(w, "kept"), await namedBy(w, "taken"), await namedBy(w, "left")], ["ws_ada", "ws_bo", "ws_cy"]);
  await w.client("ws_ada").access.phones.signedOut({ all: true });
  assert.deepEqual([await namedBy(w, "kept"), await namedBy(w, "taken"), await namedBy(w, "left")], [null, "ws_bo", "ws_cy"]);
  assert.deepEqual(listed(w, "ada"), []);
  await w.client("ws_cy").access.phones.signedOut({ all: true });
  assert.equal(await namedBy(w, "left"), null);
});

test("a code that couldn't be deleted fails the call and stays listed, so the next try deletes it", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada", "one", "a1");
  await w.withPhone("ada", "two", "a2");
  const index = w.personStore("ada").phoneIndex;
  const { clear } = index;
  let calls = 0;
  index.clear = async (...args) => {
    calls += 1;
    if (calls === 2) throw new Error("unavailable");
    return await clear(...args);
  };
  await assert.rejects(w.client("ws_ada").access.phones.signedOut({ all: true }));
  assert.equal(listed(w, "ada").length, 1);
  await w.client("ws_ada").access.phones.signedOut({ all: true });
  assert.deepEqual([await namedBy(w, "one"), await namedBy(w, "two"), listed(w, "ada")], [null, null, []]);
});

test("a save on its way when the account is deleted brings no code or address back", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  const index = w.personStore("ada").phoneIndex;
  const { set } = index;
  let land = () => {};
  let started = () => {};
  const onItsWay = new Promise((resolve) => (started = resolve));
  index.set = async (...args) => {
    started();
    await new Promise((resolve) => (land = resolve));
    return await set(...args);
  };
  const saving = w.save("ada", "late", "a1");
  await onItsWay;
  const deleting = w.client("ws_ada").access.phones.signedOut({ all: true });
  await new Promise((resolve) => setTimeout(resolve, 5));
  land();
  assert.deepEqual(await saving, { saved: false });
  await deleting;
  index.set = set;
  // Its token may live a little longer; the account is over all the same.
  assert.deepEqual(await w.save("ada", "after", "a1"), { saved: false });
  assert.deepEqual([await namedBy(w, "late"), await namedBy(w, "after"), listed(w, "ada"), keptOf(w, "ada")], [null, null, [], []]);
});

test("signed out while an alert is on its way: Expo's answer brings no copy back", { skip }, async (t) => {
  const w = await world(t);
  await w.withPhone("ada");
  w.expo.answer = (body) => {
    w.personStore("ada").person.phones.signedOut({ signIn: "s_ada" });
    return Response.json({ data: body.map(() => ({ status: "ok", id: "late" })) });
  };
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  await w.later();
  assert.deepEqual(keptOf(w, "ada"), []);
});

test("an address nobody ends is deleted by the object's own alarm, with no other alert to set it off", { skip }, async (t) => {
  const day = 86_400_000;
  // Its sign-in runs out first; or the app isn't opened for 30 days.
  for (const [ends, over] of [[NOW + 5 * day, NOW + 5 * day], [NOW + 90 * day, NOW + 30 * day]]) {
    const w = await world(t);
    await w.withPhone("ada", "ada", "a1", ends);
    await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
    assert.equal((await w.later()).length, 1);
    await new Promise((resolve) => setImmediate(resolve));
    assert.ok(w.alarmOf("ada") !== null && w.alarmOf("ada") <= NOW + day + 10_000);
    w.clock.now += day;
    await w.object("ada").alarm();
    assert.deepEqual(keptOf(w, "ada"), [`phones ${phone("ada")}`]);
    w.clock.now = over - 1000;
    await w.object("ada").alarm();
    assert.deepEqual(keptOf(w, "ada"), [`phones ${phone("ada")}`]);
    w.clock.now = over;
    await w.object("ada").alarm();
    assert.deepEqual(keptOf(w, "ada"), []);
    assert.equal(w.personStore("ada").person.phones.clearAt(), null);
  }
});
