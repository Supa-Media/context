/**
 * An AI connection's note mailboxes in the note's own workspace object (`src/workspaceStore/mailJoins.js`,
 * `src/mail/joins.js`; SUPA-93, 2027-01-02), over real workspace and person objects. The control plane is a small one
 * that answers a join, a carry, a leave and a hand-over as `apps/convex/functions/noteMail.ts` does
 * (`apps/convex/__tests__/noteMail/carry.test.ts` holds the real one to the same).
 *
 * ## Sabotage record (2027-01-02)
 *
 * The grant check dropped from `BOX` → "only the connection that joined". `judge.sees` dropped from `pathOf` → "its
 * new name is not told". Another workspace's object never asked → "found in its own"; its reach check dropped → the same. `taken` ignored in `join` → "a name is one connection's". `deadAmong` answering none →
 * "an ended connection's name is free"; answering all → "a name is one connection's". The bound-bot check dropped from
 * the hand-over → "only a login bound as that bot".
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { actWorld } from "./mailActWorld.mjs";
import { workspaceClient } from "../src/workspaceStore/api.js";
import { mailboxesFor } from "../src/mail/joins.js";
import { sha256Hex } from "../src/controlPlane/index.js";

const TEAM = "wTeam";
const NOTE = "inbox/mail/plan.md";
const AI = "some_ai_client";

/** The control plane's half: its rows, and how many times it was asked anything. */
function plane() {
  const rows = [];
  const asked = [];
  let made = 0;
  const view = (row) => ({ mailboxId: row.mailboxId, workspaceId: TEAM, path: row.path, name: row.name, readThrough: row.readThrough ?? null, ...(row.jobId ? {} : { plain: true }), ...(row.moved ? { moved: true } : {}) });
  const on = (path, name) => rows.filter((row) => row.path === path && row.name === name && !row.moved);
  const own = (token, path, name) => on(path, name).find((row) => row.token === token);
  return {
    rows,
    asked,
    async joinMailbox(token, _ws, path, name, jobId, _machine, readThrough = "2027-01-01T00:00:00.000Z") {
      asked.push("join");
      const mine = own(token, path, name);
      if (mine) return { mailbox: view(Object.assign(mine, jobId ? { jobId } : {})) };
      if (on(path, name).length > 0) return { error: "name_taken" };
      rows.push({ token, path, name, jobId, mailboxId: `mb_old${String((made += 1)).padStart(8, "0")}`, readThrough });
      return { mailbox: view(rows.at(-1)) };
    },
    async carryMailbox(token, _ws, path, name, step) {
      asked.push(`carry ${step}`);
      const mine = own(token, path, name);
      if (mine) return { mailbox: view(Object.assign(mine, step === "moved" && !mine.jobId ? { moved: true } : {})) };
      return on(path, name).length > 0 ? { error: "name_taken" } : { free: true };
    },
    async getMailbox(token, mailboxId) {
      asked.push("get");
      const row = rows.find((each) => each.mailboxId === mailboxId && each.token === token);
      return row ? view(row) : null;
    },
    async leaveMailbox(token, _ws, path, name) {
      asked.push("leave");
      const left = rows.filter((row) => row.path === path && row.token === token && !row.moved && (name === undefined || row.name === name));
      for (const row of left) rows.splice(rows.indexOf(row), 1);
      return { left: left.map((row) => row.name) };
    },
    async markMailRead() {
      asked.push("read");
      return { ok: true };
    },
    async handOverBotJoins() {
      asked.push("handover");
      return { moved: 0 };
    },
  };
}

async function world() {
  const made = await actWorld();
  await made.put(NOTE, "# Plan\n");
  const control = plane();
  const connect = async (who, grantId, extra = {}) =>
    await workspaceClient(made.env, `p${who}`).access.connections.put([{ grantId, clientId: AI, clientName: "App", workspaceId: TEAM, scopes: ["context:read", "context:write"], tokenHash: await sha256Hex(`${grantId}a`), refreshHash: await sha256Hex(`${grantId}r`), expiresAt: Date.now() + 3_600_000, status: "active", at: 1, ...extra }]);
  /** One connection's `store.mail`; `scope` is what it may read. */
  const as = (grantId, who = "nora", { scope = "team", clientId = AI, at = TEAM, reaches = [TEAM, `p${who}`], ...session } = {}) =>
    mailboxesFor(
      { objectReading: { client: workspaceClient(made.env, at), scope, names: [], workspaceId: at, userId: `u${who}` } },
      { accessToken: grantId, workspaceId: at, workspaces: reaches.map((workspaceId) => ({ workspaceId })), grantId, actorClientId: clientId, actorUserId: `u${who}`, ...session },
      control,
      { env: made.env },
    );
  const rename = (path, next) => {
    const row = made.team.sql.exec("SELECT * FROM ws_rows WHERE path = ?", path).toArray()[0];
    made.team.rows.put([{ id: row.id, noteId: row.note_id, path: next, kind: "file", storageKey: row.storage_key, etag: row.etag, at: 9_999_999_999_999 }]);
  };
  return { ...made, control, connect, as, rename, client: workspaceClient(made.env, TEAM) };
}

test("a new join lives in the note's object, and reading and marking it ask nobody else", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const mine = w.as("g1");
  const { mailbox } = await mine.join(NOTE, "builder");
  assert.match(mailbox.mailboxId, /^mb_[a-f0-9]{16}_wTeam$/);
  assert.equal(w.control.rows.length, 0);
  assert.deepEqual(await mine.join(NOTE, "builder"), { mailbox }, "joining again is the same mailbox");
  w.control.asked.length = 0;
  assert.deepEqual(await mine.get(mailbox.mailboxId), mailbox);
  await mine.read(mailbox.mailboxId, "2099-01-01T00:00:00.000Z");
  await mine.read(mailbox.mailboxId, "2098-01-01T00:00:00.000Z");
  assert.equal((await mine.get(mailbox.mailboxId)).readThrough, "2099-01-01T00:00:00.000Z", "a read mark never goes back");
  assert.deepEqual(w.control.asked, []);
});

test("only the connection that joined reaches a mailbox", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  await w.connect("kim", "g2");
  const { mailbox } = await w.as("g1").join(NOTE, "builder");
  assert.equal(await w.as("g2", "kim").get(mailbox.mailboxId), null);
  await w.as("g2", "kim").read(mailbox.mailboxId, "2099-01-01T00:00:00.000Z");
  assert.deepEqual(await w.as("g2", "kim").leave(NOTE), { left: [] });
  assert.deepEqual(await w.as("g1").get(mailbox.mailboxId), mailbox);
});

test("a hidden note is not joined, and its new name is not told to who joined it", async () => {
  const w = await world();
  await w.connect("lee", "g1");
  await w.connect("lee", "g2");
  const { mailbox } = await w.as("g1", "lee").join(NOTE, "builder");
  const rules = { etag: "m.2", accessVersion: 2, folders: [{ prefix: "inbox", visibility: "team" }], notes: [{ path: NOTE, visibility: "private" }] };
  await w.client.rules.put(rules, "member");
  // Its own mailbox, as it joined it; a new name the note is given since is not told.
  w.rename(NOTE, "inbox/mail/secret-name.md");
  await w.client.rules.put({ ...rules, etag: "m.3", accessVersion: 3, notes: [{ path: "inbox/mail/secret-name.md", visibility: "private" }] }, "member");
  assert.equal((await w.as("g1", "lee").get(mailbox.mailboxId)).path, NOTE);
  // The control plane, which has never heard of the note's setting, is what answers for a note this object hides.
  assert.equal((await w.client.mail.join({ path: "inbox/mail/secret-name.md", grantId: "g2", name: "other", scope: "team", groups: [], audience: "member", userId: "ulee" })).found, false);
});

test("a name is one connection's, in either home", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  await w.connect("kim", "g2");
  await w.as("g1").join(NOTE, "builder");
  assert.deepEqual(await w.as("g2", "kim").join(NOTE, "builder"), { error: "name_taken" });
  // A job's join is the control plane's, and is refused a name held in the object.
  assert.deepEqual(await w.as("gt", "kim", { clientId: "context_texts" }).join(NOTE, "builder", "job_12345678"), { error: "name_taken" });
  // And the other way about.
  await w.as("gt", "kim", { clientId: "context_texts" }).join(NOTE, "runner", "job_12345678");
  assert.deepEqual(await w.as("g2", "kim").join(NOTE, "runner"), { error: "name_taken" });
});

test("an ended connection's name is free, and one nobody can answer for is not", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  await w.connect("kim", "g2");
  await w.as("g1").join(NOTE, "builder");
  await workspaceClient(w.env, "pnora").access.connections.revoke("g1", Date.now());
  const taken = await w.as("g2", "kim").join(NOTE, "builder");
  assert.equal(taken.mailbox?.name, "builder");
  // A guest's own object is not among the members', so nothing here says its connection ended.
  await w.as("guest", "zed").join(NOTE, "visitor");
  assert.deepEqual(await w.as("g2", "kim").join(NOTE, "visitor"), { error: "name_taken" });
  // A member who has left holds nothing.
  await w.connect("lee", "g3");
  await w.as("g3", "lee").join(NOTE, "leaver");
  assert.deepEqual(await w.as("g2", "kim").join(NOTE, "leaver"), { error: "name_taken" });
  w.team.members.remove("members", ["ulee"], Date.now());
  assert.equal((await w.as("g2", "kim").join(NOTE, "leaver")).mailbox?.name, "leaver");
});

test("a mailbox joined before the move is carried under its own id, once", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "builder")).mailbox;
  const mine = w.as("g1");
  const carried = await mine.get(old.mailboxId);
  assert.deepEqual(carried, { mailboxId: old.mailboxId, workspaceId: TEAM, path: NOTE, name: "builder", readThrough: "2027-01-01T00:00:00.000Z" });
  w.control.asked.length = 0;
  assert.deepEqual(await mine.get(old.mailboxId), carried);
  assert.deepEqual(w.control.asked, []);
  assert.deepEqual(await mine.leave(NOTE), { left: ["builder"] });
  assert.equal(await mine.get(old.mailboxId), null, "a left mailbox does not come back");
});

test("a carry the control plane could not mark keeps the mailbox and frees its name for nobody", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  await w.connect("kim", "g2");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "builder")).mailbox;
  const carry = w.control.carryMailbox;
  w.control.carryMailbox = async (...args) => {
    if (args[4] === "moved") throw new Error("away");
    return await carry(...args);
  };
  assert.equal((await w.as("g1").get(old.mailboxId)).mailboxId, old.mailboxId);
  assert.deepEqual(await w.as("g2", "kim").join(NOTE, "builder"), { error: "name_taken" });
  await w.as("g1").read(old.mailboxId, "2099-01-01T00:00:00.000Z");
  assert.equal((await w.as("g1").get(old.mailboxId)).readThrough, "2099-01-01T00:00:00.000Z");
});

test("two first uses at once carry one mailbox, and neither loses it", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "builder")).mailbox;
  const both = await Promise.all([w.as("g1").get(old.mailboxId), w.as("g1").get(old.mailboxId)]);
  assert.deepEqual(both.map((box) => box?.mailboxId), [old.mailboxId, old.mailboxId]);
  assert.equal((await w.as("g1").get(old.mailboxId)).mailboxId, old.mailboxId);
  assert.equal(w.control.rows[0].moved, true);
});

test("a carry that stopped after the object kept it is settled by the next join", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "builder")).mailbox;
  const judged = { scope: "team", groups: [], audience: "member", userId: "unora", grantId: "g1" };
  await w.client.mail.join({ path: NOTE, name: "builder", claim: { mailboxId: old.mailboxId, readThrough: null }, ...judged });
  w.rename(NOTE, "inbox/mail/renamed.md");
  await w.put(NOTE, "# Another\n");
  const fresh = (await w.as("g1").join(NOTE, "builder")).mailbox;
  assert.notEqual(fresh.mailboxId, old.mailboxId);
  assert.equal(w.control.rows[0].moved, true);
  assert.equal((await w.as("g1").get(old.mailboxId)).path, "inbox/mail/renamed.md");
});

test("a mailbox passed on a call to another workspace is found in its own", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  await w.connect("kim", "g2");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "older")).mailbox;
  const { mailbox } = await w.as("g1").join(NOTE, "builder");
  await w.as("g1").get(old.mailboxId);
  const home = w.as("g1", "nora", { at: "pnora" });
  assert.deepEqual(await home.get(mailbox.mailboxId), mailbox);
  await home.read(mailbox.mailboxId, "2099-01-01T00:00:00.000Z");
  await w.as("g1").read(old.mailboxId, "2099-01-01T00:00:00.000Z");
  for (const id of [mailbox.mailboxId, old.mailboxId]) {
    const found = await home.get(id);
    assert.equal(found.workspaceId, TEAM);
    assert.equal(found.readThrough, "2099-01-01T00:00:00.000Z", "the mark kept in its own workspace");
  }
  // Never another connection's, and never a workspace this session does not reach.
  assert.equal(await w.as("g2", "kim", { at: "pkim" }).get(mailbox.mailboxId), null);
  assert.equal(await w.as("g1", "nora", { at: "pnora", reaches: ["pnora"] }).get(mailbox.mailboxId), null);
});

test("a new note at a carried note's old path is joined afresh, and a left mailbox stays left", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const old = (await w.control.joinMailbox("g1", TEAM, NOTE, "builder")).mailbox;
  await w.as("g1").get(old.mailboxId);
  w.rename(NOTE, "inbox/mail/renamed.md");
  await w.put(NOTE, "# Another\n");
  const fresh = (await w.as("g1").join(NOTE, "builder")).mailbox;
  assert.notEqual(fresh.mailboxId, old.mailboxId);
  assert.deepEqual(await w.as("g1").leave("inbox/mail/renamed.md"), { left: ["builder"] });
  assert.equal(await w.as("g1").get(old.mailboxId), null);
  assert.equal((await w.as("g1").get(fresh.mailboxId)).path, NOTE);
});

test("a connection that joins again as a job keeps how far it had read", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const { mailbox } = await w.as("g1").join(NOTE, "builder");
  await w.as("g1").read(mailbox.mailboxId, "2099-01-01T00:00:00.000Z");
  const job = (await w.as("g1").join(NOTE, "builder", "job_12345678")).mailbox;
  assert.equal(job.readThrough, "2099-01-01T00:00:00.000Z");
  assert.equal((await w.as("g1").join(NOTE, "builder")).mailbox.mailboxId, job.mailboxId, "its one join under that name");
});

test("a job's, a helper's and Tex's own mailboxes stay the control plane's", async () => {
  const w = await world();
  for (const session of [{ clientId: "context_texts" }, { clientId: "context_tex_machine_run" }, { helper: { name: "x" } }, { seatRun: {} }]) {
    const box = (await w.as("g9", "nora", session).join(NOTE, "one")).mailbox;
    assert.equal((await w.as("g9", "nora", session).get(box.mailboxId)).mailboxId, box.mailboxId);
  }
  assert.equal(w.control.rows.length, 1);
  assert.equal(w.control.rows[0].moved, undefined);
});

test("a hand-over moves a bot's earlier login's joins, and only to a login bound as that bot", async () => {
  const w = await world();
  for (const [who, id] of [["kim", "gOld"], ["nora", "gNew"], ["nora", "gOther"], ["lee", "gAgent"]]) await w.connect(who, id);
  const SECOND = "inbox/mail/second.md";
  const THIRD = "inbox/mail/third.md";
  await w.put(SECOND, "# Two\n");
  await w.put(THIRD, "# Three\n");
  await w.as("gOld", "kim").join(NOTE, "atlas");
  await w.as("gOther").join(SECOND, "atlas");
  await w.as("gAgent", "lee").join(THIRD, "atlas");
  const from = ["gOld", "gOther"];
  assert.deepEqual(await w.as("gNew").handOver("atlas", from), { moved: 0 }, "only a login bound as that bot");
  await w.client.mail.bind({ grantId: "gNew", bot: "atlas", name: "Atlas" });
  assert.deepEqual(await w.as("gNew").handOver("atlas", from), { moved: 1 });
  const holder = (path) => w.team.sql.exec("SELECT j.grant_id AS g FROM ws_mail_joins j JOIN ws_rows r ON r.id = j.note WHERE r.path = ?", path).toArray()[0].g;
  // The same person's other login keeps its own, and so does an agent that only shares the name.
  assert.deepEqual([NOTE, SECOND, THIRD].map(holder), ["gNew", "gOther", "gAgent"]);
});

test("a renamed note's mailbox goes with it", async () => {
  const w = await world();
  await w.connect("nora", "g1");
  const { mailbox } = await w.as("g1").join(NOTE, "builder");
  w.rename(NOTE, "inbox/mail/renamed.md");
  assert.equal((await w.as("g1").get(mailbox.mailboxId)).path, "inbox/mail/renamed.md");
});
