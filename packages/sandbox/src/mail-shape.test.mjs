import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { APPS, BOTS, CLOSED_IN_CROWD, CROWD_PATH, facePng, LEAVERS, mailNotes, peopleNotes } from "./mail-shape.mjs";
import { saveAll, sessionOf } from "./mail-shape-seed.mjs";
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
