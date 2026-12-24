/**
 * Group chats with people in them (SUPA-292; Seyi, 2026-12-24: "easily create groups"), from the page and from a tool,
 * against the real gateway and workspace object (`mailActWorld.mjs`): made with their first message, in the Inbox of
 * whoever is in them, open to the workspace's team, and to nobody outside it. Invented people, bots and mail only.
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import { actWorld as emptyWorld } from "./mailActWorld.mjs";
import { groupMembersOf, groupNameFrom, groupNameOf, groupNoteText, regrouped } from "../src/mail/botGroups.js";
import { workspaceClient } from "../src/workspaceStore/api.js";

// The control plane knows four accounts by name; Zed's is nobody in the workspace `team`.
const ACCOUNTS = { nora: "unora", kim: "ukim", lee: "ulee", zed: "uzed" };
const without = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const url = String(input?.url ?? input);
  if (!url.endsWith("/gateway/privacy")) return await without(input, init);
  const body = JSON.parse(init?.body ?? (await input.clone().text()));
  if (body.op !== "resolveHandles") return await without(input, init);
  return Response.json({ ok: true, resolved: body.handles.map((handle) => ({ handle, grantee: ACCOUNTS[handle.slice(1)] ? { kind: "user", id: ACCOUNTS[handle.slice(1)] } : null })) });
};

/** The world with its bots' cards read, as a workspace with an areas folder has them. */
const actWorld = async () => {
  const w = await emptyWorld();
  await w.put("areas/boats/about.md", "# Boats\n");
  w.team.areaRoutines.bots.forget?.();
  return w;
};

const REGATTA = "inbox/mail/groups/regatta-week.md";
const start = (members, more = {}) => ({ start: { group: { name: "Regatta week", members, ...more.group }, topic: more.topic ?? "Boats", text: more.text ?? "Who is bringing the boats?" } });
const chatsOf = async (w, who, view) => (await w.page(who, { ask: "chats", view })).chats ?? [];
const groupIn = async (w, who, view, title = "Regatta week") => (await chatsOf(w, who, view)).find((row) => row.title === title) ?? null;
const membersAt = (w, path = REGATTA) => groupMembersOf(w.textAt(path));

test("a name is made from who is in it, and a changed group keeps its mail", () => {
  assert.equal(groupNameFrom(["Marlow", "Quill", "@ada"]), "Marlow, Quill and @ada");
  const long = groupNameFrom(Array.from({ length: 12 }, (_, index) => `Someone called ${index}`));
  assert.ok(long.length <= 80 && /and \d+ more$/.test(long), long);
  const text = groupNoteText({ id: "g-00000001", name: "Regatta week", members: ["@ada", "muse", "quill"], lines: ["2026-12-24T10:00:00.000Z @ada -> everyone: # Regatta week"] });
  const next = regrouped(text, { name: "Race $& week", members: ["@ada", "quill"] });
  assert.deepEqual([groupNameOf(next), groupMembersOf(next)], ["Race $& week", ["@ada", "quill"]]);
  assert.match(next, /\n# Race \$& week\n\nMail between @ada and quill\.\n/);
  assert.match(next, /everyone: # Regatta week\n/, "a message that says the old name is left as it was");
  assert.equal(regrouped("# A note\n", { name: "x", members: ["a", "b"] }), null);
});

test("a person starts a group with people and bots, and it is in each member's Inbox and Team for the rest", async () => {
  const w = await actWorld();
  const made = await w.page("nora", start(["pos-2", "birch", "@kim"]));
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.equal(made.chat, w.idAt(REGATTA));
  assert.deepEqual(membersAt(w), ["@kim", "@nora", "atlas", "birch"]);
  assert.deepEqual(w.lines(REGATTA).map((line) => [line.from, line.to]), [["@nora", "everyone"]]);
  for (const who of ["nora", "kim"]) {
    const row = await groupIn(w, who, "inbox");
    assert.ok(row, `${who} has it in Inbox`);
    assert.deepEqual(row.group, { in: true });
    assert.equal(await groupIn(w, who, "team"), null);
  }
  assert.deepEqual((await groupIn(w, "kim", "inbox")).with.map((each) => each.name).sort(), ["@nora", "Atlas", "Birch"]);
  // Lee may only read, and isn't in it: the team can read a group, under Team.
  const seen = await groupIn(w, "lee", "team");
  assert.deepEqual(seen?.group, { in: false });
  assert.equal(await groupIn(w, "lee", "inbox"), null);
});

test("a group nobody named is called by who is in it, and a second one of that name stands beside it", async () => {
  const w = await actWorld();
  const made = await w.page("nora", start(["atlas", "birch"], { group: { name: "" } }));
  assert.equal(made.status, 200, JSON.stringify(made));
  assert.ok(await groupIn(w, "nora", "inbox", "Atlas and Birch"));
  // Pressed again by a page that lost the answer: the same group, not a second one.
  const again = await w.page("nora", start(["atlas", "birch"], { group: { name: "" }, topic: "Oars" }));
  assert.equal(again.chat, made.chat);
  await w.page("nora", { group: { chat: made.chat, name: "Rowers", add: ["@kim"] } });
  const beside = await w.page("nora", start(["atlas", "birch"], { group: { name: "" } }));
  assert.equal(beside.status, 200, JSON.stringify(beside));
  assert.notEqual(beside.chat, made.chat);
});

test("a person's group is named in any alphabet, and two of them are never taken for one", async () => {
  const w = await actWorld();
  const boats = await w.page("nora", start(["atlas", "birch"], { group: { name: "船の週" } }));
  assert.equal(boats.status, 200, JSON.stringify(boats));
  assert.ok(await groupIn(w, "nora", "inbox", "船の週"));
  const again = await w.page("nora", start(["atlas", "birch"], { group: { name: "船の週" }, topic: "Oars" }));
  assert.equal(again.chat, boats.chat);
  const crew = await w.page("nora", start(["atlas", "birch"], { group: { name: "乗組員" } }));
  assert.equal(crew.status, 200, JSON.stringify(crew));
  assert.notEqual(crew.chat, boats.chat);
  const taken = await w.page("nora", start(["atlas", "@kim"], { group: { name: "船の週" } }));
  assert.match(taken.problem, /already a group/);
  // Only the number is left of either in a note's name, and they are still two names.
  const race = await w.page("nora", start(["atlas", "birch"], { group: { name: "Регата 2026" } }));
  const meeting = await w.page("nora", start(["atlas", "birch"], { group: { name: "Встреча 2026" } }));
  assert.deepEqual([race.status, meeting.status], [200, 200], JSON.stringify([race, meeting]));
  assert.notEqual(race.chat, meeting.chat);
  assert.match((await w.page("nora", start(["atlas", "@kim"], { group: { name: "регата  2026" } }))).problem, /already a group/);
});

test("a name another group has is refused, and so are too few, too many and strangers", async () => {
  const w = await actWorld();
  await w.page("nora", start(["atlas", "birch"]));
  const taken = await w.page("nora", start(["atlas", "@kim"]));
  assert.deepEqual([taken.status, taken.problem], [409, "There's already a group with that name. Pick another name."]);
  const few = await w.page("nora", start(["atlas"], { group: { name: "Two" } }));
  assert.match(few.problem, /at least three/);
  const many = await w.page("nora", start(Array.from({ length: 13 }, (_, n) => `bot${n}`), { group: { name: "Crowd" } }));
  assert.match(many.problem, /at most 12/);
  for (const stranger of ["@zed", "@nobody", "ghost", "pos-9", "everyone", "role:pos-2x"]) {
    const refused = await w.page("nora", start(["atlas", stranger], { group: { name: "Strangers" } }));
    assert.deepEqual([refused.status, refused.problem], [409, "Someone you picked can't be in a group. Pick someone else."], stranger);
  }
  assert.equal(w.idAt("inbox/mail/groups/strangers.md"), null, "nothing was made");
  assert.equal((await w.page("lee", start(["atlas", "birch"], { group: { name: "Lee's" } }))).status, 403, "a member who may only read starts none");
});

test("members are added, taken out and the group renamed, at once and by its members alone", async () => {
  const w = await actWorld();
  const { chat } = await w.page("nora", start(["atlas", "birch"]));
  const outsider = await w.page("kim", { group: { chat, add: ["@kim"] } });
  assert.deepEqual([outsider.status, outsider.problem], [403, "You aren't in this group, so you can't change it."]);
  assert.ok(await groupIn(w, "kim", "team"));
  assert.deepEqual(await w.page("nora", { group: { chat, add: ["@kim"], name: "Race week" } }), { status: 200, ok: true, chat });
  assert.deepEqual(membersAt(w), ["@kim", "@nora", "atlas", "birch"]);
  assert.ok(await groupIn(w, "kim", "inbox", "Race week"), "in Inbox with no new message");
  assert.equal(w.lines(REGATTA).length, 1, "a change writes no message");
  // Taken out by position, as the page names a bot that holds one.
  assert.equal((await w.page("kim", { group: { chat, remove: ["pos-3", "@nora"] } })).status, 200);
  assert.deepEqual(membersAt(w), ["@kim", "atlas"]);
  assert.equal(await groupIn(w, "nora", "inbox", "Race week"), null);
  assert.deepEqual((await groupIn(w, "nora", "team", "Race week"))?.group, { in: false });
  const last = await w.page("kim", { group: { chat, remove: ["@kim"] } });
  assert.match(last.problem, /someone else in it/);
  assert.equal((await w.page("kim", { group: { chat, remove: ["birch"] } })).status, 409);
  assert.equal((await w.page("kim", { group: { chat, name: "  " } })).status, 400);
  assert.equal((await w.page("kim", { group: { chat: w.idAt("bots/nora/atlas/about.md"), name: "x" } })).status, 404, "only a group's own note");
});

test("a bot in it answers by name or to all, and one taken out can do neither", async () => {
  const w = await actWorld();
  const { chat, thread } = await w.page("nora", start(["atlas", "birch", "@kim"]));
  await w.bind("nora", "atlas");
  const tid = thread.split(":")[1];
  const said = await w.tool("noraAi", "write", { action: "mail", context: "@team", path: REGATTA, args: { text: "I have two boats.", to: "@kim", reply_to: tid, used: 1 } });
  assert.equal(said.isError, false, said.text);
  assert.deepEqual([w.lines(REGATTA)[1].from, w.lines(REGATTA)[1].to], ["atlas", "everyone"]);
  assert.equal(w.lines(REGATTA)[1].text, "@kim I have two boats.", "a person is named in the words, and everyone in the group reads it");
  const reply = await w.page("kim", { reply: { thread, text: "Bring both." } });
  assert.equal(reply.status, 200, JSON.stringify(reply));
  assert.equal(w.lines(REGATTA)[2].to, "everyone", "what a person says in a group is said to the group");
  await w.page("nora", { reply: { thread, text: "Thanks all." } });
  assert.equal(w.lines(REGATTA)[3].to, "everyone");
  await w.page("nora", { group: { chat, remove: ["atlas"] } });
  const after = await w.tool("noraAi", "write", { action: "mail", context: "@team", path: REGATTA, args: { text: "Still here?", used: 1 } });
  assert.equal(after.isError, true);
  assert.match(after.text, /you \(atlas\) are not in this group/);
});

test("a bot that checks in hears what a person said to its group until it reads it, and owes nothing for it", async () => {
  const w = await actWorld();
  const { thread } = await w.page("nora", start(["atlas", "birch", "@kim"]));
  const tid = thread.split(":")[1];
  const inbox = w.team.areaRoutines.inbox;
  const heard = (bot) => inbox.check(bot).filter((item) => item.note === REGATTA);
  const counted = (bot) => inbox.counts().find((each) => each.bot === bot)?.count ?? 0;
  const before = counted("birch");
  for (const bot of ["atlas", "birch"]) assert.deepEqual(heard(bot).map(({ kind, from, ask, group, thread: at }) => ({ kind, from, ask, group, at })), [{ kind: "mail", from: "@nora", ask: false, group: true, at: tid }], bot);
  assert.deepEqual(heard("atlas-two"), []);
  assert.equal(w.team.sql.exec("SELECT COUNT(*) AS n FROM ws_ask_states WHERE note = ?", REGATTA).toArray()[0].n, 0, "it has no time limit, so it never escalates");
  // Its answer to all clears its own, and is a note to the other bot, not another thing to hear.
  await w.bind("nora", "atlas");
  const said = await w.tool("noraAi", "write", { action: "mail", context: "@team", path: REGATTA, args: { text: "I have two.", reply_to: tid, used: 1 } });
  assert.equal(said.isError, false, said.text);
  assert.deepEqual(heard("atlas"), []);
  assert.deepEqual(heard("birch").map((item) => item.from), ["@nora"]);
  assert.equal(counted("birch"), before, "nothing is owed");
  const note = { noteId: w.idAt(REGATTA), note: REGATTA };
  inbox.read("birch", note, Date.now() + 1);
  assert.deepEqual(heard("birch"), [], "read is enough");
  // An ask to one of them stays an ask, whatever is said to all after it.
  inbox.add({ bot: "birch", ...note, kind: "mail", from: "@nora", ask: true, addressed: "one", thread: tid });
  inbox.add({ bot: "birch", ...note, kind: "mail", from: "@kim", addressed: "group", thread: tid });
  assert.deepEqual(heard("birch").map(({ from, ask }) => [from, ask]), [["@nora", true]]);
  assert.equal(counted("birch"), before + 1);
});

test("a group's name is the one it goes by now, for a rename and for a new group", async () => {
  const w = await actWorld();
  const boats = await w.page("nora", start(["atlas", "birch"]));
  const crew = await w.page("nora", start(["atlas", "@kim"], { group: { name: "Crew" } }));
  const taken = [409, "There's already a group with that name. Pick another name."];
  const same = await w.page("nora", { group: { chat: crew.chat, name: "regatta  WEEK" } });
  assert.deepEqual([same.status, same.problem], taken);
  assert.equal((await w.page("nora", { group: { chat: crew.chat, name: "CREW" } })).status, 200, "its own name, written another way");
  assert.equal((await w.page("nora", { group: { chat: boats.chat, name: "Race week" } })).status, 200);
  const started = await w.page("nora", start(["birch", "@kim"], { group: { name: "Race week" } }));
  assert.deepEqual([started.status, started.problem], taken);
  assert.equal((await w.page("nora", start(["atlas", "birch"], { group: { name: "Race week" }, topic: "Oars" }))).chat, boats.chat, "the same people and name is that group");
  assert.equal((await w.page("nora", { group: { chat: crew.chat, name: "Regatta week" } })).status, 200, "a name its group has left is free");
  // A group Kim can't open is not told to them, not even by its name being taken.
  const quiet = await w.page("nora", start(["atlas", "birch"], { group: { name: "Quiet" } }));
  await w.page("nora", { group: { chat: quiet.chat, name: "Quiet plans" } });
  w.team.rows.putRules({ ...w.team.rows.rules(), accessVersion: 2, notes: [{ path: "inbox/mail/groups/quiet.md", visibility: "private" }] });
  assert.equal((await w.page("nora", start(["atlas", "@kim"], { group: { name: "Quiet plans" } }))).status, 409);
  const kims = await w.page("kim", start(["atlas", "birch"], { group: { name: "Quiet plans" } }));
  assert.equal(kims.status, 200, JSON.stringify(kims));
  assert.notEqual(kims.chat, quiet.chat);
});

test("a group is pinned like any chat, and stays a group there once only the reader and one other are left", async () => {
  const w = await actWorld();
  const { chat } = await w.page("nora", start(["atlas", "birch"]));
  assert.equal((await w.page("nora", { pin: { chat, on: true } })).status, 200);
  const pinned = async (who) => ((await w.page(who, { ask: "chats", view: "inbox" })).pinned ?? []).map(({ title, group, section }) => ({ title, group, section }));
  assert.deepEqual(await pinned("nora"), [{ title: "Regatta week", group: { in: true }, section: "others" }]);
  assert.deepEqual(await pinned("kim"), []);
  await w.page("nora", { group: { chat, remove: ["birch"], name: "Race week" } });
  assert.deepEqual(await pinned("nora"), [{ title: "Race week", group: { in: true }, section: "others" }]);
});

test("an AI client changes a group through the same tool", async () => {
  const w = await actWorld();
  await w.page("nora", start(["atlas", "birch"]));
  const changed = await w.tool("noraAi", "write", { action: "mail", context: "@team", path: REGATTA, args: { group: "Race week", add: ["@kim"], remove: ["birch"] } });
  assert.equal(changed.isError, false, changed.text);
  assert.deepEqual(membersAt(w), ["@kim", "@nora", "atlas"]);
  assert.equal(groupNameOf(w.textAt(REGATTA)), "Race week");
});

test("nobody outside the workspace can find, read or be put in a group, and it is no link", async () => {
  const w = await actWorld();
  await w.page("nora", start(["atlas", "birch"], { text: "The secret mooring is Quay Nine." }));
  const noteId = w.idAt(REGATTA);
  const client = workspaceClient(w.env, "wTeam");
  // A guest: signed in, one note of this workspace shared with them, and no member of it.
  const guest = { scope: "team", groups: [], audience: "guest", userId: "uzed" };
  // The same asks do find it for the team, or the guest's silence would prove nothing.
  const lee = { ...guest, audience: "member", userId: "ulee" };
  assert.match(JSON.stringify(await client.mailRows.ask({ ask: "chats", view: "team", ...lee })), /Regatta/);
  assert.match(JSON.stringify(await client.mailRows.ask({ ask: "search", q: "mooring", ...lee })), /mooring/);
  const answers = [
    await client.mailRows.ask({ ask: "chats", view: "team", ...guest }),
    await client.mailRows.ask({ ask: "search", q: "mooring", ...guest }),
    await client.mailRows.ask({ ask: "threads", chat: noteId, ...guest }),
    await client.mailRows.who({ names: ["atlas", "pos-2", "@nora"], ...guest }),
  ];
  for (const answer of answers) assert.doesNotMatch(JSON.stringify(answer), /Regatta|mooring|Quay|Atlas"/, JSON.stringify(answer));
  const row = (await client.rows.resolve({ noteIds: [noteId], ...guest })).rows?.[0];
  assert.notEqual(row?.found, true);
  // As open as the folder is to the team, and nothing wider.
  assert.doesNotMatch(w.textAt(REGATTA), /visibility: public|share/);
});
