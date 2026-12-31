import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { APPS, BOTS, CLOSED_IN_CROWD, CROWD_PATH, facePng, LEAVERS, mailNotes, MANY_WAITING, NEWCOMER, pageNotes, peopleNotes, WAITING_IN_ONE, WAITS_BY_AGE } from "./mail-shape.mjs";
import { saveAll, sessionOf } from "./mail-shape-seed.mjs";
import comments from "../../shared/src/comments.cjs";
import { docAsks } from "../../../apps/mcp/src/workspaceStore/docAskLines.js";
import { assigneeLine } from "../../../apps/mcp/src/projects/object/assigneeRoutes.js";
import { linesOf, rowsOf } from "../../../apps/mcp/src/workspaceStore/mailRows/shapes.js";

const now = Date.UTC(2026, 11, 23, 1);
const notes = mailNotes({ owner: "alpha", handle: "@alpha", now });
const rows = new Map(notes.map((note) => [note.path, rowsOf(linesOf(note.text), { noteId: note.path, chat: note.path })]));
const isOpen = (thread) => thread.state !== "closed" && !(thread.closes_at !== null && thread.closes_at <= now);

test("as much mail as a busy workspace, and the gateway's own reader reads every line of it", () => {
  assert.equal(notes.length, 1200);
  assert.equal(new Set(notes.map((note) => note.path)).size, 1200);
  let messages = 0;
  for (const note of notes) {
    assert.equal(rows.get(note.path).messages.length, note.messages, note.path);
    assert.equal(rows.get(note.path).threads.length, note.threads, note.path);
    messages += note.messages;
  }
  assert.ok(Math.abs(messages - 33_000) < 600, `${messages} messages`);
  assert.ok(Math.max(...notes.map((note) => note.text.length)) > 500_000, "one chat is over 500 KB");
});

test("one group note: a dozen names, apps and leavers among them, 208 closed threads and none open", () => {
  const crowd = rows.get(CROWD_PATH);
  const writers = new Set(crowd.messages.map((message) => message.sender));
  assert.equal(crowd.threads.length, CLOSED_IN_CROWD);
  assert.equal(crowd.threads.filter(isOpen).length, 0);
  assert.ok(writers.size >= 12 && writers.has("@alpha") && APPS.some((name) => writers.has(name)) && LEAVERS.some((name) => writers.has(name)));
});

test("old mail has no subject, and each of the reader's reports has something open", () => {
  const all = [...rows.values()].flatMap((each) => each.messages);
  const old = all.filter((message) => message.reply_to === null && message.kind !== "close" && message.at < now - 13 * 86_400_000);
  assert.ok(old.length > 1000 && old.every((message) => !message.text.startsWith("[topic:")));
  for (const bot of BOTS.filter((each) => each.parent === "pos-1")) assert.ok(rows.get(`inbox/mail/direct/pos-1--${bot.pos}.md`).threads.some(isOpen), bot.id);
});

test("every note says when it was made and changed, as production's saves do, and the same seed gives the same mail", () => {
  for (const note of [...notes, ...peopleNotes({ owner: "alpha", handle: "@alpha", account: "acct", now })]) assert.match(note.text, /^---\n(?:.*\n)*?created: \d{4}-\d\d-\d\d\nmodified: \d{4}-\d\d-\d\d\n---\n/, note.path);
  assert.deepEqual(mailNotes({ owner: "alpha", handle: "@alpha", now }), notes);
});

const jwt = (claims) => `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`;
const state = (origin) => ({ origins: [{ origin, localStorage: [{ name: "__convexAuthJWT_httpsexampledeploymentconvexcloud", value: jwt({ sub: "acct|session", iss: "https://example-deployment.convex.site" }) }] }] });

test("only a preview's session is taken", () => {
  assert.deepEqual(sessionOf(state("https://context-router-pr12.example.workers.dev")).account, "acct");
  assert.equal(sessionOf(state("https://context-router-pr12.example.workers.dev")).convexUrl, "https://example-deployment.convex.cloud");
  for (const origin of ["https://context.lc", "https://context-router-staging.example.workers.dev", "https://context-router-pr12.example.workers.dev.evil.test"]) assert.throws(() => sessionOf(state(origin)), /not a preview/);
});

test("a note that is there is left, a dropped save is tried again, and a refusal stops the run", async () => {
  const tried = {};
  const write = async (path) => {
    tried[path] = (tried[path] ?? 0) + 1;
    if (path === "there") throw Object.assign(new Error("x"), { data: { code: "CONFLICT" } });
    if (path === "dropped" && tried[path] === 1) throw new Error("fetch failed");
    if (path === "refused") throw Object.assign(new Error("x"), { data: { code: "FORBIDDEN" } });
  };
  const pause = async () => {};
  assert.deepEqual(await saveAll([{ path: "a" }, { path: "there" }, { path: "dropped" }], write, { pause }), { written: 2, there: 1 });
  await assert.rejects(saveAll([{ path: "refused" }], write, { pause }), /refused: FORBIDDEN/);
});

test("a bot's picture is a PNG of its own, named on its card, and a bot without one names none", () => {
  const face = facePng("fern");
  assert.equal(face.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
  assert.equal(inflateSync(face.subarray(41, face.length - 16)).length, 64 * (1 + 64 * 3));
  assert.deepEqual(face, facePng("fern"));
  assert.notDeepEqual(face, facePng("otto"));
  const cards = new Map(peopleNotes({ owner: "alpha", handle: "@alpha", account: "a1", now, faces: { fern: "paste-1.png" } }).map((note) => [note.path, note.text]));
  assert.match(cards.get("bots/alpha/fern/about.md"), /^avatar: paste-1\.png$/m);
  assert.doesNotMatch(cards.get("bots/alpha/otto/about.md"), /avatar/);
});

// Seven of the eight were the bot's plain lines to the reader, which no longer wait on a person (Seyi, 2026-12-23,
// t_iih2): only the one sent as an ask waits on them now.
test("one report has eight threads from the bot to the reader, and only the one sent as an ask waits on them", () => {
  const path = `inbox/mail/direct/pos-1--${MANY_WAITING}.md`;
  const waiting = rows.get(path).threads.filter((thread) => isOpen(thread) && ["pos-1", "role:pos-1"].includes(thread.waiting_on));
  assert.equal(WAITING_IN_ONE, 8);
  assert.equal(waiting.length, 1);
  const text = notes.find((note) => note.path === path).text;
  const asked = text.split("\n").filter((line) => / to role:pos-1 \[ask\]/.test(line)).map((line) => /\[topic: ([^\]]+)\]/.exec(line)?.[1]);
  assert.deepEqual(waiting.map((thread) => thread.topic).filter((topic) => asked.includes(topic)), ["Sign the night log"]);
  assert.ok(notes.every((note) => !note.path.includes(NEWCOMER.pos) && !note.text.includes(NEWCOMER.id)));
  assert.ok(peopleNotes({ owner: "alpha", handle: "@alpha", account: "a1", now }).some((note) => note.text.includes(`actor: ${NEWCOMER.id}`)));
});

test("two projects are the reader's and two pages hold a comment the gateway reads as an ask", () => {
  const pages = pageNotes({ handle: "@alpha", now });
  assert.equal(pages.filter((page) => assigneeLine(page.text) === "alpha").length, 2);
  const asks = pages.flatMap(({ text }) => docAsks(text, { botOf: (tag) => (BOTS.some((bot) => bot.id === tag) ? tag : null), comments: comments.parseComments(text).threads, now }));
  assert.deepEqual(asks.map((ask) => ask.bot), ["marlowe", "quill"]);
  assert.ok(asks.every((ask) => ask.due > now && ask.thread !== null));
});

test("an ask from before subjects has ended by itself, and two later ones, a day and six days old, have not", () => {
  const waits = rows.get(`inbox/mail/direct/pos-1--${WAITS_BY_AGE}.md`).threads.filter((thread) => thread.state === "waiting" && thread.waiting_on === "role:pos-1" && now - thread.last_at > 19 * 3_600_000);
  assert.deepEqual(waits.map((thread) => [new Date(thread.last_at).toISOString().slice(0, 10), isOpen(thread)]).sort(), [["2026-12-02", false], ["2026-12-17", true], ["2026-12-22", true]]);
});
