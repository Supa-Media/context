/**
 * Position memory through the gateway (SUPA-235, `tools/notes/positionMemorySave.js`): the chart read back from the
 * workspace object and the connection's bound bots decide every save, move and search aimed at a position's records.
 * The positions, people and bots here are invented.
 */
import test from "node:test";
import assert from "node:assert/strict";

import { positionMemoryMove, positionMemorySave, positionMemorySearch } from "../src/tools/notes/positionMemorySave.js";
import { memoryAccess, memoryPathOf, signRecord, wrongPlace } from "../src/organization/positionMemory.js";
import { toolWriteNote } from "../src/tools/notes/write.js";
import { toolSearchNotes } from "../src/tools/search.js";

const NOW = Date.parse("2026-12-16T09:00:00Z");
const seats = [
  // Published before its note moved into a folder: the flat path still names the folder `lead`.
  { id: "pos-1", kind: "human", actor: "user-lee", parent: null, areas: [], path: "organization/positions/lead.md", aliases: ["lead"] },
  { id: "pos-3", kind: "bot", actor: "vale", parent: "pos-1", areas: [], path: "organization/positions/product-lead/about.md", aliases: ["product-lead"] },
  { id: "pos-4", kind: "bot", actor: "vale", parent: "pos-1", areas: [], path: "organization/positions/engineering-lead/about.md", aliases: ["engineering-lead"] },
  { id: "pos-9", kind: "bot", actor: "quill", parent: "pos-1", areas: [] },
];
const links = [{ from: "pos-9", to: "pos-1", powers: ["obligations"], positions: ["pos-1"], grantedBy: "pos-1", expiresAt: null }];

let grant = 0;
/** A store as the gateway builds one: this connection bound as `bots`, signed in as `userId` with `role`. */
function storeFor({ bots = [], userId = "user-of-bot", role = "editor", flag = "on", chart = { mailSeats: seats, links } } = {}) {
  const client = {
    readDecision: async ({ decisionId }) =>
      decisionId === "chart" && chart ? { ok: true, decision: { version: 2, record: chart } } : { ok: false, reason: "missing" },
    mail: { bound: async () => ({ served: true, bots: bots.map((bot) => ({ bot })) }) },
  };
  return {
    env: { CONTEXT_ORG_CORE: flag },
    actor: { workspaceId: "ws-acme", workspaceSlug: "acme", userId, clientId: "connector", grantId: `grant-${++grant}`, role },
    objectReading: { home: "object", workspaceId: "ws-acme", scope: "team", userId, client },
  };
}

const lesson = (text, extra = "") => `---\ntitle: Rollback\n${extra}---\n${text}\n`;

test("the holder's lesson is saved signed for its position; a former holder, another bot and a person are refused", async () => {
  const path = "organization/positions/product-lead/lessons/rollback.md";
  const saved = await positionMemorySave(storeFor({ bots: ["vale"] }), path, lesson("Confirm the rollback check"), { now: NOW });
  assert.match(saved.content, /^position: "pos-3"$/m);
  assert.match(saved.content, /^written_by: "vale for pos-3"$/m);
  assert.match(saved.content, /^title: Rollback$/m);
  assert.match(saved.content, /Confirm the rollback check/);
  // Holder changed in the chart: the same connection is refused at once, with nothing about who holds it now.
  const moved = { mailSeats: seats.map((s) => (s.id === "pos-3" ? { ...s, actor: "nova" } : s)), links };
  const refused = await positionMemorySave(storeFor({ bots: ["vale"], chart: moved }), path, lesson("late"), { now: NOW });
  assert.match(refused.refusal, /does not act for that position/);
  assert.doesNotMatch(refused.refusal, /nova|pos-3/);
  assert.ok((await positionMemorySave(storeFor({ bots: ["nova"], chart: moved }), path, lesson("x"), { now: NOW })).content);
  assert.ok((await positionMemorySave(storeFor({ bots: ["quill"] }), path, lesson("x"), { now: NOW })).refusal);
  assert.ok((await positionMemorySave(storeFor({ userId: "user-sam" }), path, lesson("x"), { now: NOW })).refusal);
  // No chart published: only an owner lays out a position's folder.
  assert.ok((await positionMemorySave(storeFor({ bots: ["vale"], chart: null }), path, lesson("x"), { now: NOW })).refusal);
  assert.ok((await positionMemorySave(storeFor({ userId: "user-lee", role: "owner", chart: null }), path, lesson("x"), { now: NOW })).content);
});

test("an Executive assistant writes for its person only within its power's positions, signed as acting for them", async () => {
  const saved = await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/lead/lessons/fyi.md", lesson("Batch FYI mail", "under: obligations\n"), { now: NOW });
  assert.match(saved.content, /^written_by: "quill for user-lee, under obligations"$/m);
  // A power it does not hold, or a position outside its limit, gives it nothing.
  assert.ok((await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/lead/lessons/fyi.md", lesson("x", "under: mail\n"), { now: NOW })).refusal);
  assert.ok((await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/product-lead/lessons/fyi.md", lesson("x", "under: obligations\n"), { now: NOW })).refusal);
});

test("instructions and decisions are an owner's; about.md is the position's note; the holder keeps its records", async () => {
  const vale = storeFor({ bots: ["vale"] });
  for (const part of ["AGENTS.md", "decisions/launch.md"])
    assert.ok((await positionMemorySave(vale, `organization/positions/product-lead/${part}`, "# x\n", { now: NOW })).refusal, part);
  // A seat's routines are its holder's to keep too, and unsigned: the clock reads their front matter (Dev, 2026-12-21).
  for (const part of ["MEMORY.md", "playbooks/release.md", "handovers/2026-12-16.md", "routines/every-hour/sweep.md"])
    assert.ok((await positionMemorySave(vale, `organization/positions/product-lead/${part}`, "# x\n", { now: NOW })).content, part);
  assert.equal((await positionMemorySave(vale, "organization/positions/product-lead/routines/daily/x.md", "---\nat: 9am\n---\nx\n", { now: NOW })).content, "---\nat: 9am\n---\nx\n");
  assert.ok((await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/product-lead/routines/daily/x.md", "# x\n", { now: NOW })).refusal);
  const owner = storeFor({ userId: "user-lee", role: "owner" });
  assert.match((await positionMemorySave(owner, "organization/positions/product-lead/AGENTS.md", "# x\n", { now: NOW })).content, /# x/);
  // The position's own note is saved like any note: its workspace role and access decide, as for the flat note before.
  assert.equal(await positionMemorySave(storeFor({ userId: "user-sam" }), "organization/positions/product-lead/about.md", "# x\n", { now: NOW }), null);
  assert.deepEqual(memoryPathOf("organization/positions/product-lead/about.md"), { folder: "product-lead", part: "about.md" });
  // A file of its own in a position folder is no record kind: refused with where records go.
  assert.match((await positionMemorySave(vale, "organization/positions/product-lead/notes.md", "# x\n", { now: NOW })).refusal, /belongs with the position/);
});

test("a position's records live in its slug folder, beside its about.md: a save under its pos-N is pointed there", async () => {
  const answer = await positionMemorySave(storeFor({ bots: ["vale"] }), "organization/positions/pos-3/lessons/x.md", lesson("x"), { now: NOW });
  assert.match(answer.refusal, /organization\/positions\/product-lead\//);
  // Told only to whoever acts for it.
  const stranger = await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/pos-3/lessons/x.md", lesson("x"), { now: NOW });
  assert.doesNotMatch(stranger.refusal, /product-lead|pos-3/);
  // A seat published before its note moved still names its slug folder; the record is signed with the permanent ID.
  const lee = await positionMemorySave(storeFor({ userId: "user-lee" }), "organization/positions/lead/lessons/x.md", lesson("x"), { now: NOW });
  assert.match(lee.content, /^position: "pos-1"$/m);
  assert.match((await positionMemorySave(storeFor({ userId: "user-lee" }), "organization/positions/pos-1/lessons/x.md", lesson("x"), { now: NOW })).refusal, /organization\/positions\/lead\//);
  // A seat with no path or slug keeps its records under its ID.
  assert.ok((await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/pos-9/lessons/x.md", lesson("x"), { now: NOW })).content);
});

test("a position's record aimed at a bot's own folder is refused with where it belongs", async () => {
  const answer = await positionMemorySave(storeFor({ bots: ["vale"] }), "bots/team/vale/MEMORY.md", lesson("x", "position: pos-3\n"), { now: NOW });
  assert.match(answer.refusal, /belongs with the position/);
  // The bot's own notes stay its own.
  assert.equal(await positionMemorySave(storeFor({ bots: ["vale"] }), "bots/team/vale/MEMORY.md", lesson("x"), { now: NOW }), null);
});

test("with CONTEXT_ORG_CORE off nothing here applies, and a flat position note is never memory", async () => {
  const off = storeFor({ bots: ["quill"], flag: "off" });
  assert.equal(await positionMemorySave(off, "organization/positions/product-lead/lessons/x.md", lesson("x"), { now: NOW }), null);
  assert.deepEqual(await positionMemoryMove(off, ["organization/positions/product-lead/lessons/x.md"], { now: NOW }), null);
  assert.equal(await positionMemorySave(storeFor({ bots: ["quill"] }), "organization/positions/cto.md", "# CTO\n", { now: NOW }), null);
  assert.equal(memoryPathOf("organization/positions/cto.md"), null);
});

test("a search as a position runs only for whoever acts for it; any other search leaves position records out", async () => {
  const vale = await positionMemorySearch(storeFor({ bots: ["vale"] }), "organization/positions/pos-3/lessons", { now: NOW });
  assert.equal(vale.prefix, "organization/positions/product-lead/lessons");
  const quill = await positionMemorySearch(storeFor({ bots: ["quill"] }), "organization/positions/product-lead", { now: NOW });
  assert.match(quill.refusal, /does not act for that position/);
  const anywhere = await positionMemorySearch(storeFor({ bots: ["vale"] }), "", { now: NOW });
  assert.equal(anywhere.keep("organization/positions/product-lead/lessons/rollback.md"), false);
  assert.equal(anywhere.keep("organization/positions/product-lead/MEMORY.md"), false);
  assert.equal(anywhere.keep("organization/positions/cto.md"), true);
  // The position's note is no held record: an ordinary search still finds it, in its folder too.
  assert.equal(anywhere.keep("organization/positions/product-lead/about.md"), true);
  assert.equal(anywhere.keep("projects/orbit/brief.md"), true);
});

test("moving or archiving a position's record needs the same right as writing it", async () => {
  const lessonPath = "organization/positions/product-lead/lessons/rollback.md";
  assert.equal(await positionMemoryMove(storeFor({ bots: ["vale"] }), [lessonPath, "organization/positions/product-lead/lessons/old.md"], { now: NOW }), null);
  assert.ok((await positionMemoryMove(storeFor({ bots: ["quill"] }), [lessonPath, "archive/x.md"], { now: NOW })).refusal);
  assert.ok((await positionMemoryMove(storeFor({ bots: ["quill"] }), ["inbox/x.md", lessonPath], { now: NOW })).refusal);
  // A record folder moved whole is checked as its records are.
  assert.ok((await positionMemoryMove(storeFor({ bots: ["quill"] }), ["organization/positions/product-lead/lessons", "archive/lessons"], { now: NOW })).refusal);
  // A whole position folder moves only for an owner.
  assert.ok((await positionMemoryMove(storeFor({ bots: ["vale"] }), ["organization/positions/product-lead", "archive/product-lead"], { now: NOW })).refusal);
  assert.equal(await positionMemoryMove(storeFor({ userId: "user-lee", role: "owner" }), ["organization/positions/product-lead/", "archive/product-lead"], { now: NOW }), null);
});

test("the shared write and search paths apply the check before touching the store", async () => {
  const store = storeFor({ bots: ["quill"] });
  const wrote = await toolWriteNote(store, "team", [], new Map(), { path: "organization/positions/product-lead/lessons/x.md", content: lesson("x") });
  assert.equal(wrote.isError, true);
  assert.match(wrote.content[0].text, /does not act for that position/);
  const searched = await toolSearchNotes(store, "team", [], new Map(), "rollback", "organization/positions/product-lead/");
  assert.equal(searched.isError, true);
  assert.match(searched.content[0].text, /does not act for that position/);
});

test("the rules: signing replaces what a writer claimed, and a bot path is refused only for a position's record", () => {
  const signed = signRecord(lesson("x", 'written_by: "someone else"\nposition: pos-4\n'), { position: "pos-3", author: "vale for pos-3" });
  assert.match(signed, /^written_by: "vale for pos-3"$/m);
  assert.match(signed, /^position: "pos-3"$/m);
  assert.equal(signed.match(/^written_by:/gm).length, 1);
  assert.match(signRecord("no front matter\n", { position: "pos-3", author: "a" }), /^---\nposition: "pos-3"\nwritten_by: "a"\n---\nno front matter/);
  assert.equal(wrongPlace("bots/team/vale/notes.md", "---\nposition: pos-3\n---\n"), true);
  assert.equal(wrongPlace("areas/x/notes.md", "---\nposition: pos-3\n---\n"), false);
  // A person holding a position writes as its holder; the same person bound as a bot does not.
  assert.equal(memoryAccess({ seats, links, folder: "pos-1", mode: "write", part: "lessons", userId: "user-lee", now: NOW }).author, "user-lee for pos-1");
  assert.equal(memoryAccess({ seats, links, folder: "pos-1", mode: "write", part: "lessons", bots: ["vale"], userId: "user-lee", now: NOW }).ok, false);
});
