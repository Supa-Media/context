/**
 * Whose picture an alert shows, and everything that leaves Context with it. Real objects, Expo faked at the edge
 * (`phoneAlertsWorld.mjs`). Invented people, bots and mail only.
 */
import test from "node:test";
import assert from "node:assert/strict";

let skip = false;
try {
  await import("node:sqlite");
} catch {
  skip = "node:sqlite is not in this Node";
}
const { DIRECT, NOW, iso, noteOf, world } = skip ? {} : await import("./phoneAlertsWorld.mjs");
const PAIR = "inbox/mail/direct/pos-1--pos-2.md";
const LEAF = "upload-0123456789abcdef.png";
const CARD = "bots/ada/atlas/about.md";
const SECRET = "the budget is purple";
const line = (from, to, text, { kind, minute = 0 } = {}) => `- ${iso(NOW + minute * 1000)} ${from} to ${to}${kind ? ` [${kind}]` : ""}: ${text}`;
const TODAY = ["body", "collapseId", "data", "priority", "sound", "title", "to", "ttl"];

/** The bot atlas with a card, open to the team unless `card` says otherwise. */
async function withBot(t, { avatar = LEAF, card = "team", env = {} } = {}) {
  const w = await world(t);
  Object.assign(w.env, { GATEWAY_SECRET: "gateway-secret-for-tests-only-0123456789", PUBLIC_ORIGIN: "https://gateway.test", CONTEXT_ALERT_PICTURES: "on", ...env });
  let version = 50;
  w.setRules = (visibility) => w.store.rows.putRules({ etag: `m.${(version += 1)}`, accessVersion: version, folders: ["inbox", "projects", "areas", "bots"].map((prefix) => ({ prefix, visibility: "team" })), notes: [{ path: CARD, visibility }] });
  w.store.rows.put(["areas", "areas/product", "bots", "bots/ada", "bots/ada/atlas"].map((path, index) => ({ id: `g${index}`, path, kind: "folder", at: 1 })));
  w.setRules(card);
  await w.write("0199c000-0000-7000-8000-0000000000b1", "areas/product/about.md", "---\njob: area\n---\n\n# Product\n");
  await w.write("0199c000-0000-7000-8000-0000000000b2", CARD, `---\nholder: Atlas\nkind: agent\nbot: atlas\nbelongs_to: "@ada"\n${avatar === null ? "" : `avatar: ${avatar}\n`}---\n\n# Atlas\n`);
  return w;
}

test("a bot with a picture: its alert says where the picture is, under the same name and words", { skip }, async (t) => {
  const w = await withBot(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", SECRET)]));
  const [alert] = await w.later();
  assert.equal(alert.title, "Atlas");
  assert.equal(alert.body, "Sent you a message");
  // Apple hands an alert to the app's own part only when it is marked.
  assert.equal(alert.mutableContent, true);
  assert.deepEqual(Object.keys(alert).sort(), [...TODAY, "mutableContent"].sort());
  assert.deepEqual(Object.keys(alert.data).sort(), ["alert", "show"]);
  const { show } = alert.data;
  assert.deepEqual(Object.keys(show).sort(), ["as", "key", "name", "picture", "thread"]);
  assert.equal(show.picture, "https://gateway.test/api/alert-picture");
  assert.equal(show.as, "sender");
  assert.equal(show.name, "Atlas");
  // iOS groups by this, so it is the alert's own random id and nothing of ours.
  assert.equal(show.thread, alert.data.alert);
  for (const secret of [SECRET, "purple", "pos-1", "inbox", DIRECT, "ws_team", "u_ada", LEAF, "bots/"]) assert.equal(JSON.stringify(alert).includes(secret), false, secret);
  assert.ok(JSON.stringify(alert).length < 3_000, "Apple takes 4 KB in all");
});

test("the bot's position speaks with the bot's picture", { skip }, async (t) => {
  const w = await withBot(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("pos-2", "role:pos-1", "hello")]));
  const [alert] = await w.later();
  assert.equal(alert.data.show?.as, "sender");
});

test("with no picture to show, the alert is today's alert, to the letter", { skip }, async (t) => {
  const cases = [
    ["a bot with no picture", { avatar: null }, "atlas"],
    ["a file that is no picture", { avatar: "logo.svg" }, "atlas"],
    ["a path out of the pictures", { avatar: "../../notes/a.png" }, "atlas"],
    ["a web address, which is never fetched for anybody", { avatar: "https://pictures.example/logo.png" }, "atlas"],
    ["a person", {}, "@bo"],
    ["a bot with no card", {}, "bolt"],
    ["pictures not switched on here", { env: { CONTEXT_ALERT_PICTURES: undefined } }, "atlas"],
    ["no secret to seal with", { env: { GATEWAY_SECRET: "short" } }, "atlas"],
    ["no address of our own", { env: { PUBLIC_ORIGIN: "" } }, "atlas"],
  ];
  for (const [what, setup, from] of cases) {
    await t.test(what, async (each) => {
      const w = await withBot(each, setup);
      await w.withPhone("ada");
      await w.write(DIRECT, PAIR, noteOf([line(from, "ada", "hello")]));
      const sent = await w.later();
      assert.equal(sent.length, 1);
      assert.deepEqual(Object.keys(sent[0]).sort(), TODAY);
      assert.deepEqual(Object.keys(sent[0].data), ["alert"]);
    });
  }
});

test("someone who may not open the bot's card is told without its picture", { skip }, async (t) => {
  const w = await withBot(t, { card: "private" });
  await w.withPhone("ada");
  await w.withPhone("bo");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello"), line("atlas", "bo", "hello", { minute: 1 })]));
  const sent = await w.later();
  assert.equal(sent.length, 2);
  // Ada owns the workspace and may open it; Bo is a member and may not.
  const shown = sent.filter((each) => each.data.show !== undefined);
  assert.equal(shown.length, 1);
  assert.equal(shown[0].title, "Atlas");
  const plain = sent.find((each) => each.data.show === undefined);
  assert.deepEqual(Object.keys(plain).sort(), TODAY);
});

test("a comment by a bot shows its picture too", { skip }, async (t) => {
  const w = await withBot(t);
  await w.withPhone("ada");
  const id = "0199c000-0000-7000-8000-0000000000c1";
  await w.write(id, "projects/plan.md", "# Plan\n\nWords.\n");
  // As `commentTags.js` queues a mention.
  w.store.commentPings.itemsOf = () => [{ noteId: id, thread: "abcd", answeredAt: null, from: "atlas" }];
  w.store.phoneAlerts.commented({ who: "@ada", noteId: id, thread: "abcd", at: w.clock.now, reason: "mention" });
  const [alert] = await w.later();
  assert.equal(alert.body, "Mentioned you in a comment");
  assert.equal(alert.data.show?.as, "sender");
  assert.equal(alert.mutableContent, true);
});

test("a picture that can't be made never holds the alert back", { skip }, async (t) => {
  const w = await withBot(t);
  await w.withPhone("ada");
  await w.write(DIRECT, PAIR, noteOf([line("atlas", "ada", "hello")]));
  const { encrypt } = crypto.subtle;
  crypto.subtle.encrypt = async () => { throw new Error("no"); };
  t.after(() => { crypto.subtle.encrypt = encrypt; });
  const sent = await w.later();
  crypto.subtle.encrypt = encrypt;
  assert.equal(sent.length, 1);
  assert.deepEqual(Object.keys(sent[0]).sort(), TODAY);
});
