/**
 * EACH COMPUTER IS A NOTE (`src/machines/machineNotes.js`; docs/decisions/app-and-console/computers.md).
 *
 * `computers/<name>.md` follows a machine's row: written when it is added, changed or renamed, marked when it is
 * disconnected, and never holding a key, a grant, a code, an address, a folder, an id or anything of a run. The
 * row stays the truth, so a note that can't be written fails nothing.
 *
 * Sabotage record (applied by hand, the named test observed failing, reverted):
 *  1. `computerNote` spreading the row's facts into the front matter → "nothing of the row but its few named fields reaches the note".
 *  2. `staleComputerNotes` dropping the sum comparison → "a runner's status frames, and a change that isn't in the note, write nothing".
 *  3. `set` in `appRoutes.js` returning the sync's failure → "a note that can't be written never fails the change, and is tried again".
 *  4. `full` in `appRoutes.js` without `mine` → "a computer listed in full says whether it is the acting person's own".
 *  5. the `bots` action without `by` → "Tex sets when bots may use their computer and whose, as its own owner".
 */
import assert from "node:assert/strict";
import test from "node:test";
import { handleMachineApp } from "../src/machines/appRoutes.js";
import { computerNote, computerNotePath, computerSlug, disconnectedNote, staleComputerNotes, syncComputerNotes } from "../src/machines/machineNotes.js";
import { computerTools } from "../src/machines/texActions.js";
import { serveMachineCall } from "../src/workspaceStore/serveMachines.js";
import { opOf } from "../src/texStore/move.js";
import { FACTS, machineWorld, protocol } from "./machineWorld.mjs";

/** What a person holds once bots on their own computers are switched on for them. */
const ON = ["bots.own-computers"];

const ORIGIN = "https://mcp.example.test";
const WORKSPACE = "ws_team";

/** A workspace's notes as the writer sees them: what was saved where, and every call made. */
function fakeNotes() {
  const files = new Map();
  const calls = [];
  return {
    files,
    calls,
    failing: false,
    async save(path, content) {
      calls.push({ do: "save", path, content });
      if (this.failing) return false;
      files.set(path, content);
      return true;
    },
    async move(from, to) {
      calls.push({ do: "move", from, to });
      if (this.failing || !files.has(from) || files.has(to)) return false;
      files.set(to, files.get(from));
      files.delete(from);
      return true;
    },
  };
}

async function setup() {
  const w = machineWorld({ workspaceId: WORKSPACE });
  const env = {
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: () => ({
        async fetch(request) {
          return await serveMachineCall({ machines: w.machines, machineSockets: w.sockets }, opOf(request), JSON.parse(await request.text()));
        },
      }),
    },
  };
  const controlPlane = {
    async texMachineRevoke() {
      return { revoked: true, workspaceId: WORKSPACE };
    },
    async texMachineChatPeople() {
      return null;
    },
    async texMachinesOwned(userId) {
      return w.machines.list().filter((machine) => machine.ownerId === userId).map((machine) => ({ machineId: machine.id, workspaceId: WORKSPACE }));
    },
  };
  const notes = fakeNotes();
  const syncNotes = (where, options = {}) => syncComputerNotes(where, { ...options, notes });
  const app = (userId = "user_owner", role = "editor", handle = "nora") => ({ actorClientId: "context_console", actorUserId: userId, flags: ON, scopes: ["context:read", "context:write"], workspaceId: WORKSPACE, workspaceKind: "shared", workspaces: [{ workspaceId: WORKSPACE, slug: "devs", role, kind: "shared" }, { workspaceId: `ws_${handle}`, slug: handle, role: "owner", kind: "personal" }] });
  const ask = async (path, body, who = app()) => {
    const response = await handleMachineApp(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify({ workspaceId: WORKSPACE, ...body }) }), env, who, { path, controlPlane, syncNotes });
    return { status: response.status, body: await response.json().catch(() => null) };
  };
  return { w, env, controlPlane, notes, syncNotes, app, ask };
}

const frontMatter = (text) => Object.fromEntries(text.split("---")[1].trim().split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]));

test("a computer gets its note when it is added, with its settings in the front matter", async () => {
  const { w, notes, ask } = await setup();
  const machine = await w.add("mch_1", { name: "Studio Mac" });
  await w.connect(machine, { hello: { facts: { ...FACTS, os: "macos", memoryMb: 16384, cores: 8, whenRule: true, botRuns: true } } });
  // A runner's pairing has nobody's session, so the panel's next listing writes the note.
  const listed = await ask("/machines/app/list", {});
  assert.equal(listed.body.ok, true);
  const text = notes.files.get("computers/studio-mac.md");
  assert.ok(text, "the note is written");
  assert.deepEqual(frontMatter(text), { kind: "computer", name: '"Studio Mac"', owner: '"@nora"', system: "macos", memory_gb: "16", cores: "8", when: "always", bots: "none", slots: String(w.machines.get("mch_1").limits.slots) });
  assert.match(text, /Context writes this note from the computer's settings/);
  assert.match(text, /use the Computers panel or ask an agent/);
  assert.deepEqual(w.machines.get("mch_1").note.path, "computers/studio-mac.md");
  // The runner's kind and version, where its facts carry them as plain words.
  assert.match(computerNote({ ...w.machines.get("mch_1"), facts: { ...FACTS, runner: { kind: "context-machine", version: "0.4.1" } } }), /^runner: "context-machine 0\.4\.1"$/m);
});

test("a change from the panel rewrites the note, with its owner's handle when they are the one acting", async () => {
  const { w, notes, ask, app } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  const set = await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "away", bots: "mine", limits: { slots: 2 } } });
  assert.equal(set.body.ok, true);
  const first = frontMatter(notes.files.get("computers/studio-mac.md"));
  assert.equal(first.when, "away");
  assert.equal(first.bots, "mine");
  assert.equal(first.slots, "2");
  // Their handle, from their own session; never an id or an email.
  assert.equal(first.owner, '"@nora"');
  // The workspace's owner changing it keeps the handle the note has: they are not its owner.
  await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "never" } }, app("user_boss", "owner", "boss"));
  const second = frontMatter(notes.files.get("computers/studio-mac.md"));
  assert.equal(second.when, "never");
  assert.equal(second.owner, '"@nora"');
  assert.equal(computerNote({ name: "A", os: "linux", when: "always", bots: "none", limits: { slots: 1 } }, { owner: "nora@example.test" }).includes("owner"), false);
  assert.match(computerNote({ name: "A", os: "linux", when: "always", bots: "none", limits: { slots: 1 } }, { owner: "@nora" }), /^owner: "@nora"$/m);
});

test("nothing of the row but its few named fields reaches the note", async () => {
  const { w, notes, ask } = await setup();
  const machine = await w.add("mch_secret1", { name: "Build box", folders: ["/srv/code/private-repo"], trustedRepos: ["acme/secret-repo"], goodAt: "runs at 203.0.113.7" });
  const facts = {
    ...FACTS,
    hostname: "build-box.internal.example",
    address: "203.0.113.7",
    ip: "2001:db8::17",
    grant: "cmg_0123456789abcdef",
    pairingCode: "KQ7-4MP",
    chip: "chip at 198.51.100.9",
    repos: ["acme/secret-repo"],
    runner: { kind: "/usr/local/bin/context-machine", version: "0.4.1 on build-box.internal.example" },
  };
  // The row as an older build, or a confused runner, might have left it.
  const row = { ...w.machines.get("mch_secret1"), facts, grant: "cmg_feedfacefeedface", pairing: "ZZ9-9ZZ", signIn: { id: `si_${"a".repeat(24)}`, tool: "claude", state: "link", at: 1, url: "https://sign-in.example.test/x", userCode: "ABCD-1234" } };
  w.sql.exec("UPDATE ws_machines SET row = ? WHERE id = ?", JSON.stringify(row), "mch_secret1");
  await w.call("ws.machine.assign", w.assignment("mch_secret1", { jobId: "job_secret", title: "Secret job title", brief: "Secret brief." }));
  await ask("/machines/app/set", { machineId: "mch_secret1", patch: { when: "never" } });
  const text = notes.files.get("computers/build-box.md");
  assert.ok(text);
  const forbidden = [
    machine.keys.publicKey, "cmg_", "run-grant", "KQ7", "ZZ9", "ABCD-1234", "sign-in.example.test", "203.0.113.7", "198.51.100.9", "2001:db8", "internal.example", "/srv/code", "/usr/local",
    "secret-repo", "user_owner", "mch_secret1", "job_secret", "Secret job title", "Secret brief", "x86_64",
  ];
  for (const value of forbidden) assert.equal(text.includes(value), false, `the note holds ${value}`);
  // The disconnected note too.
  for (const value of forbidden) assert.equal(disconnectedNote(row).includes(value), false);
  // And only the lines the contract names.
  assert.deepEqual(Object.keys(frontMatter(text)), ["kind", "name", "owner", "system", "memory_gb", "cores", "when", "bots", "slots"]);
});

test("a runner's status frames, and a change that isn't in the note, write nothing", async () => {
  const { w, notes, ask } = await setup();
  const machine = await w.add("mch_1", { name: "Studio Mac" });
  const server = await w.connect(machine);
  await ask("/machines/app/list", {});
  const written = notes.calls.length;
  assert.equal(written, 1);
  for (let beat = 0; beat < 5; beat += 1) {
    w.clock.at += 30_000;
    await w.frame(server, { type: "status", ready: true, busy: beat, freeMemoryMb: 4000 - beat });
    await ask("/machines/app/list", {});
  }
  // More time today and a chat's rule are the row's, and not the note's.
  await ask("/machines/app/raise", { machineId: "mch_1", minutes: 30 });
  await ask("/machines/app/set", { machineId: "mch_1", patch: { goodAt: "long builds" } });
  await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "always" } });
  await ask("/machines/app/list", {});
  assert.equal(notes.calls.length, written, "an unchanged note is not written again");
  assert.equal(protocol.invalid("Status", { type: "status", ready: true, busy: 0, freeMemoryMb: 1 }), null);
  assert.equal(staleComputerNotes(w.machines.list()).length, 0);
});

test("renaming a computer moves its note", async () => {
  const { w, notes, ask } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  await ask("/machines/app/list", {});
  await ask("/machines/app/set", { machineId: "mch_1", patch: { name: "Ada's Mini!" } });
  assert.deepEqual(notes.calls.filter((call) => call.do === "move"), [{ do: "move", from: "computers/studio-mac.md", to: "computers/ada-s-mini.md" }]);
  assert.equal(notes.files.has("computers/studio-mac.md"), false);
  assert.match(notes.files.get("computers/ada-s-mini.md"), /^name: "Ada's Mini!"$/m);
  assert.equal(w.machines.get("mch_1").note.path, "computers/ada-s-mini.md");
});

test("two computers of one name get two notes, and a name is always a safe file name", async () => {
  const { w, notes, ask } = await setup();
  await w.add("mch_aaaa1111", { name: "MacBook" });
  await ask("/machines/app/list", {});
  await w.add("mch_bbbb2222", { name: "macbook" });
  await ask("/machines/app/list", {});
  assert.deepEqual([...notes.files.keys()].sort(), ["computers/macbook-mchbbbb2.md", "computers/macbook.md"]);
  for (const name of ["../../etc/passwd", "a/b\\c", "..", "", "\n# title\n---", "Ünïcode Bøx", "x".repeat(300)]) {
    const path = computerNotePath({ id: "mch_1", name });
    assert.match(path, /^computers\/[a-z0-9][a-z0-9-]{0,80}\.md$/, name);
    assert.equal(computerNote({ id: "mch_1", name }).split("\n").filter((line) => line.trim() === "---").length, 2, "a name can't close the front matter");
  }
  assert.equal(computerSlug(""), "computer");
});

test("a disconnected computer's note says so, and is not written again", async () => {
  const { w, notes, ask } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  await ask("/machines/app/list", {});
  const gone = await ask("/machines/app/disconnect", { machineId: "mch_1" });
  assert.equal(gone.body.ok, true);
  const text = notes.files.get("computers/studio-mac.md");
  assert.match(text, /^connected: false$/m);
  assert.match(text, /This computer was disconnected from Context/);
  assert.equal(text.includes("when:"), false);
  assert.deepEqual(w.machines.goneNotes(), []);
  const calls = notes.calls.length;
  await ask("/machines/app/list", {});
  assert.equal(notes.calls.length, calls);
});

test("a computer that left on its own has its note marked at the next change", async () => {
  const { w, notes, ask } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  await w.add("mch_2", { name: "Old server" });
  await ask("/machines/app/list", {});
  // `/machines/leave`: the machine gives its own grant back, with nobody's session.
  await w.call("ws.machine.remove", { id: "mch_2", reason: "revoked" });
  assert.deepEqual(w.machines.goneNotes(), [{ id: "mch_2", path: "computers/old-server.md" }]);
  await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "never" } });
  assert.match(notes.files.get("computers/old-server.md"), /^connected: false$/m);
  assert.deepEqual(w.machines.goneNotes(), []);
});

test("a note that can't be written never fails the change, and is tried again", async () => {
  const { w, notes, ask, env, controlPlane, app } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  notes.failing = true;
  const set = await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "away" } });
  assert.equal(set.body.ok, true);
  assert.equal(set.body.machine.when, "away");
  assert.equal(w.machines.get("mch_1").when, "away");
  assert.equal(w.machines.get("mch_1").note, undefined);
  // A writer that throws, and no writer at all (this session can't open the workspace's notes): the same.
  for (const syncNotes of [async () => { throw new Error("storage down"); }, undefined]) {
    const path = "/machines/app/set";
    const response = await handleMachineApp(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify({ workspaceId: WORKSPACE, machineId: "mch_1", patch: { when: "always" } }) }), env, app(), { path, controlPlane, syncNotes });
    assert.equal((await response.json()).ok, true);
  }
  const gone = await ask("/machines/app/disconnect", { machineId: "mch_1" });
  assert.equal(gone.body.ok, true);
  // The next change writes it.
  await w.add("mch_2", { name: "Second" });
  notes.failing = false;
  await ask("/machines/app/set", { machineId: "mch_2", patch: { when: "away" } });
  assert.match(notes.files.get("computers/second.md"), /^when: away$/m);
});

test("the note takes its folder's visibility: the writer names a path and its text, and nothing that widens", async () => {
  const { w, ask, env, controlPlane, app } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  const asked = [];
  const notes = { save: async (...args) => (asked.push(args), true), move: async (...args) => (asked.push(args), true) };
  await syncComputerNotes({ env, session: app(), controlPlane, workspaceId: WORKSPACE }, { notes });
  assert.equal(asked.length, 1);
  assert.equal(asked[0].length, 2);
  const text = asked[0][1];
  for (const word of ["visibility", "public", "share", "link", "people:", "team"]) assert.equal(text.toLowerCase().includes(word), false, word);
  // A reader without write scope writes nothing from a listing.
  const reader = { ...app(), scopes: ["context:read"] };
  const calls = [];
  const path = "/machines/app/list";
  await handleMachineApp(new Request(`${ORIGIN}${path}`, { method: "POST", body: JSON.stringify({ workspaceId: WORKSPACE }) }), env, reader, { path, controlPlane, syncNotes: async () => void calls.push(1) });
  assert.equal(calls.length, 0);
  void ask;
});

test("the writer's own tools are write_note and move_note with a path and text only", async () => {
  // `openComputerNotes` is the only place a tool is named: its save carries no visibility, people or link.
  const source = await (await import("node:fs/promises")).readFile(new URL("../src/machines/machineNotes.js", import.meta.url), "utf8");
  assert.match(source, /done\("write_note", \{ path, content \}\)/);
  assert.match(source, /done\("move_note", \{ source: from, destination: to \}\)/);
  assert.equal(/set_visibility|create_link|visibility:/.test(source), false);
});

test("a mail-only device is a session, not a computer: it gets no note", async () => {
  const { w, notes, ask } = await setup();
  await w.add("mch_mail", { name: "A session", mailOnly: true });
  await ask("/machines/app/list", {});
  assert.equal(notes.calls.length, 0);
});

test("a pairing or a setting can't say where a note is", async () => {
  const { w } = await setup();
  await w.add("mch_1", { name: "Studio Mac", note: { path: "computers/x.md", sum: "00000000" } });
  assert.equal(w.machines.get("mch_1").note, undefined);
  assert.equal((await w.call("ws.machine.set", { id: "mch_1", patch: { note: { path: "computers/x.md", sum: "00000000" } } })).code, "bad_setting");
  // And the record itself takes only a path under computers/.
  await w.call("ws.machine.notes", { record: [{ id: "mch_1", note: { path: "bots/owner/card.md", sum: "00000000" } }] });
  assert.equal(w.machines.get("mch_1").note, undefined);
});

test("a computer listed in full says whether it is the acting person's own", async () => {
  const { w, ask, app } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  const [own] = (await ask("/machines/app/list", {})).body.machines;
  assert.equal(own.mine, true);
  assert.equal(own.runs, true);
  // The workspace's owner runs it, and it is still not theirs.
  const [run] = (await ask("/machines/app/list", {}, app("user_boss", "owner", "boss"))).body.machines;
  assert.equal(run.runs, true);
  assert.equal(run.mine, false);
  // Another member's glimpse says neither.
  const [glimpse] = (await ask("/machines/app/list", {}, app("user_ade", "member", "ade"))).body.machines;
  assert.equal(glimpse.mine, undefined);
  assert.equal(glimpse.runs, undefined);
  // The other routes that answer with a computer.
  assert.equal((await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "away" } })).body.machine.mine, true);
  assert.equal((await ask("/machines/app/set", { machineId: "mch_1", patch: { when: "always" } }, app("user_boss", "owner", "boss"))).body.machine.mine, false);
  assert.equal((await ask("/machines/app/raise", { machineId: "mch_1", minutes: 5 })).body.machine.mine, true);
});

const ownTexts = (userId = "user_owner") => ({ actorClientId: "context_texts", actorUserId: userId, flags: ON, accessToken: "cat_fake_texts", workspaceId: "ws_personal", workspaces: [] });

test("Tex sets when bots may use their computer and whose, as its own owner", async () => {
  const { w, env, controlPlane, notes, syncNotes } = await setup();
  const machine = await w.add("mch_1", { name: "Studio Mac" });
  await w.connect(machine, { hello: { facts: { ...FACTS, whenRule: true, botRuns: true } } });
  const run = async (session, words, args) => {
    const result = await computerTools({ env, session, controlPlane, group: null, words, syncNotes })[0].call(args);
    return { error: result.isError === true, said: result.content[0].text };
  };
  const set = await run(ownTexts(), "let my bots use my computer when I'm away", { do: "bots", when: "away", bots: "mine" });
  assert.equal(set.error, false, set.said);
  assert.match(set.said, /only their own/);
  assert.equal(w.machines.get("mch_1").when, "away");
  assert.equal(w.machines.get("mch_1").bots, "mine");
  // The note follows an agent's change as it does the panel's.
  assert.match(notes.files.get("computers/studio-mac.md"), /^bots: mine$/m);
  // Told what to do only on a computer that isn't set up for bots.
  assert.doesNotMatch(set.said, /set up for bots/);
  await w.connect(machine, { hello: { facts: { ...FACTS, whenRule: true } } });
  const notYet = await run(ownTexts(), "let my bots use my computer", { do: "bots", bots: "mine" });
  assert.match(notYet.said, /isn't set up for bots yet: the command under Add a computer, in the Computers panel, does that\.$/);
  // One of the two alone, and a word that is not one of them.
  assert.equal((await run(ownTexts(), "every bot here can use my computer", { do: "bots", bots: "workspace" })).error, false);
  assert.equal(w.machines.get("mch_1").bots, "workspace");
  assert.equal(w.machines.get("mch_1").when, "away");
  assert.equal((await run(ownTexts(), "bots can use my computer whenever", { do: "bots", when: "whenever" })).error, true);
  assert.equal((await run(ownTexts(), "bots on my computer", { do: "bots" })).error, true);
  assert.equal(w.machines.get("mch_1").when, "away");
  // Not from words that aren't theirs, and never on somebody else's computer.
  assert.equal((await run(ownTexts(), "what's the weather", { do: "bots", bots: "none" })).error, true);
  controlPlane.texMachinesOwned = async () => [{ machineId: "mch_1", workspaceId: WORKSPACE }];
  assert.equal((await run(ownTexts("user_ade"), "let every bot use the computer", { do: "bots", bots: "none" })).error, true);
  assert.equal(w.machines.get("mch_1").bots, "workspace");
  // The object is told who acts: without it, `bots` is refused there too.
  assert.equal((await w.call("ws.machine.set", { id: "mch_1", patch: { bots: "none" } })).code, "not_allowed");
  // List says how it is set.
  assert.match((await run(ownTexts(), "", { do: "list" })).said, /bots: every bot of its workspace, only while they are away from it/);
});

test("Tex's rename and disconnect carry the note with them", async () => {
  const { w, env, controlPlane, notes, syncNotes } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  const run = async (words, args) => (await computerTools({ env, session: ownTexts(), controlPlane, group: null, words, syncNotes })[0].call(args)).isError === true;
  assert.equal(await run("rename my computer to Mini", { do: "rename", name: "Mini" }), false);
  assert.ok(notes.files.has("computers/mini.md"));
  assert.equal(await run("disconnect my computer", { do: "disconnect" }), false);
  assert.match(notes.files.get("computers/mini.md"), /^connected: false$/m);
});

test("switched off, a computer gets no note, and Tex neither says nor changes whose bots may use it", async () => {
  const { w, env, controlPlane, notes, syncNotes, app, ask } = await setup();
  await w.add("mch_1", { name: "Studio Mac" });
  const off = { ...app(), flags: ["bots.grant-per-run"] };
  assert.equal((await ask("/machines/app/list", {}, off)).body.machines.length, 1);
  assert.equal((await ask("/machines/app/set", { machineId: "mch_1", patch: { name: "Mini" } }, off)).body.ok, true);
  const run = (words, args) => computerTools({ env, session: { ...ownTexts(), flags: [] }, controlPlane, group: null, words, syncNotes })[0].call(args);
  const set = await run("let my bots use my computer", { do: "bots", bots: "mine", when: "never" });
  assert.equal(set.isError, true);
  assert.deepEqual([w.machines.get("mch_1").bots, w.machines.get("mch_1").when], ["none", "always"]);
  assert.doesNotMatch(JSON.stringify(await run("", { do: "list" })), /bots/);
  // Nor is it offered: neither the word, its arguments nor what they mean.
  const offered = (flags) => computerTools({ env, session: { ...ownTexts(), flags }, controlPlane, group: null, words: "", syncNotes })[0].tool;
  for (const flags of [[], ["tex.no-group-lending"]]) {
    assert.doesNotMatch(JSON.stringify(offered(flags)), /bots|"when"/);
    assert.match(JSON.stringify(offered([...ON, ...flags])), /"bots"/);
  }
  assert.equal(notes.files.size, 0);
  // The same calls with it on write the note, so the silence above is the switch's.
  await ask("/machines/app/list", {});
  assert.ok(notes.files.has("computers/mini.md"));
});
