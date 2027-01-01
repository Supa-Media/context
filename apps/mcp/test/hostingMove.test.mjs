// Moving a workspace between Context Cloud and its owner's Mac (`src/workspaceStore/hostingMove.js`,
// `src/http/hostingMove.js`): over the real workspace object and the real route.
import { test } from "node:test";
import assert from "node:assert/strict";
import { digestOf, HOLD_MS, SWITCH_MS } from "../src/workspaceStore/hostingMove.js";
import { APPROVAL, etag, moving, NEW, OTHER, SERVER, TOKEN } from "./hostingMove.helpers.mjs";
import { workspaceId } from "./moveLinks.helpers.mjs";

test("the review says what moves, and who else opens it", async () => {
  const m = await moving();
  assert.deepEqual(await m.step({ action: "survey", to: "mac" }), { status: 200, ok: true, place: "cloud", notes: 3, files: 0, bytes: 15, people: 1 });
  assert.equal(m.mark(), "cloud");
});

test("a workspace that cannot be carried whole says why, in words, and nothing is dropped", async () => {
  for (const [spoil, words] of [
    [(m) => m.raw.rows.put([{ id: "pic", path: "projects/pic.png", noteId: NEW(1), storageKey: `files/${NEW(1)}.png`, kind: "file", at: 9e12 }]), /pictures, PDFs, sheets.*has 1/],
    [(m) => m.add("projects/locked.md", "---\ncontext_encryption: v1\n---\nx"), /1 note is locked with a key/],
    [(m) => m.add("projects/ odd.md", "x"), /can't keep.* odd\.md/],
    [(m) => m.raw.objects.delete(m.keyOf(m.idAt("projects/a.md"))), /could not be read/],
    [(m) => (m.plane.blocked = "This workspace has a website."), /website/],
  ]) {
    const m = await moving();
    await spoil(m);
    const answer = await m.step({ action: "survey", to: "mac" });
    assert.match(answer.blocked ?? answer.message, words);
    // Going ahead anyway stops before anyone is asked.
    if (m.plane.blocked) continue;
    const items = await m.listed();
    await m.step({ action: "hold", token: TOKEN });
    await m.approve("mac");
    assert.deepEqual(await m.commit(items), { status: 409, ok: false, code: "CHANGED" });
    assert.equal(m.plane.local, null);
  }
});

test("a workspace born on its computer gets a place here, closed to all but that computer, before a note is sent", async () => {
  const m = await moving({});
  m.plane.local = SERVER;
  m.raw.rows.setHome("bucket");
  const room = (extra = {}) => m.step({ action: "room", serverId: SERVER, notes: 2, ...extra });
  assert.deepEqual(await m.step({ action: "survey", to: "cloud", notes: 2 }), { status: 200, ok: true, notes: 0, files: 0, bytes: 0, people: 1 });
  assert.equal(m.plane.told.notes, 2);
  // Being made, then made here but not whole yet: nothing can be sent, and nothing is marked.
  m.plane.ready = false;
  assert.deepEqual(await room({ start: true }), { status: 200, ok: true, ready: false });
  assert.deepEqual(m.plane.told, { notes: 2, start: true });
  m.plane.ready = true;
  assert.equal((await room()).ready, false);
  assert.equal(m.plane.told.start, false);
  assert.equal((await m.apply([{ op: "folder", path: "x" }])).code, "NOT_READY");
  m.raw.rows.setHome("object");
  assert.notEqual((await m.apply([{ op: "folder", path: "x" }])).ok, true); // Nor before it is this Mac's.
  assert.equal(m.mark(), "cloud");
  assert.equal((await room()).ready, true);
  assert.equal((await room()).ready, true); // Asked twice, a lost answer costs nothing.
  assert.equal(m.mark(), "mac");
  assert.equal((await m.step({ action: "hold", token: TOKEN })).code, "ALREADY_LOCAL");
  assert.equal((await m.apply([{ op: "folder", path: "x" }], { serverId: OTHER })).code, "ANOTHER_MAC");
  const text = "# Born here\n";
  assert.deepEqual((await m.apply([{ op: "folder", path: "plans" }, { op: "create", id: NEW(1), path: "plans/a.md", text }])).results, [{ ok: true }, { ok: true }]);
  await m.approve("cloud");
  const local = [{ id: NEW(1), path: "plans/a.md", kind: "note", etag: etag(text), team: true }];
  assert.equal((await m.back([{ ...local[0], etag: etag("other") }])).code, "CHANGED");
  assert.equal(m.plane.local, SERVER);
  assert.equal((await m.back(local)).ok, true);
  assert.equal(m.plane.local, null);
  assert.equal(m.mark(), "cloud");
});

test("no place here is said in words, and only the computer that has the notes can ask for one", async () => {
  const m = await moving({});
  m.plane.local = SERVER;
  assert.equal((await m.step({ action: "room", serverId: OTHER, start: true })).code, "NO_ROOM");
  assert.equal((await m.step({ action: "room", serverId: "no" })).code, "BAD_CALL");
  // `adopt` is ordered by the gateway after the control plane has answered, never asked for.
  assert.equal((await m.step({ action: "adopt", serverId: OTHER })).code, "BAD_CALL");
  assert.equal(m.mark(), "cloud");
  m.plane.blocked = "The free plan in Context Cloud holds 1,000 notes.";
  assert.match((await m.step({ action: "room", serverId: SERVER, start: true })).message, /holds 1,000/);
  m.raw.rows.setHome("bucket");
  assert.match((await m.step({ action: "survey", to: "cloud", notes: 1001 })).blocked, /holds 1,000/);
  assert.equal(m.mark(), "cloud");
});

test("a copy keeps ids, places and exact text, and marks private what the team cannot read", async () => {
  const m = await moving();
  const items = await m.listed();
  const at = Object.fromEntries(items.map((item) => [item.path, item]));
  assert.deepEqual(Object.keys(at).sort(), ["archive", "hr", "hr/pay.md", "inbox", "projects", "projects/a.md", "projects/plans", "projects/plans/b.md"]);
  assert.equal(at["projects/a.md"].team, true);
  assert.equal(at["hr/pay.md"].team, false);
  assert.equal(at.hr.team, false);
  const { notes } = await m.step({ action: "read", ids: [at["hr/pay.md"].id, NEW(9)] });
  assert.deepEqual(notes, [{ id: at["hr/pay.md"].id, etag: etag("secret\n"), text: "secret\n" }, { id: NEW(9), gone: true }]);
  assert.equal(notes[0].etag, at["hr/pay.md"].etag);
});

test("nobody but the owner, on their own Mac app, takes a step", async () => {
  const m = await moving();
  await m.toMac();
  const text = JSON.stringify(m.textOf(m.idAt("hr/pay.md")));
  const steps = [
    { action: "survey", to: "mac" }, { action: "list" }, { action: "read", ids: [m.idAt("hr/pay.md")] }, { action: "hold", token: TOKEN }, { action: "release", token: TOKEN },
    { action: "apply", serverId: SERVER, ops: [{ op: "trash", id: m.idAt("projects/a.md") }] },
    { action: "commit", token: TOKEN, digest: "0".repeat(32), serverId: OTHER, approval: APPROVAL }, { action: "return", serverId: SERVER, digest: "0".repeat(32), approval: APPROVAL, known: [] },
  ];
  const workspaces = (role, id = workspaceId, kind = "shared") => ({ workspaces: [{ workspaceId: id, slug: "team", role, kind, grantedNames: [] }] });
  for (const grant of [
    { clientDesktopShell: false }, { clientDesktopShell: "yes" }, { clientId: "context_console" }, { clientId: "context_bot" },
    { scopes: ["context:read", "context:write"] }, { scopes: ["context:read", "context:private"] },
    { actorUserId: "editor", ...workspaces("editor") }, { actorUserId: "stranger", workspaces: [] },
    // A grant that says owner of someone the workspace itself does not.
    { actorUserId: "editor", ...workspaces("owner") }, { actorUserId: "stranger", ...workspaces("owner") },
    workspaces("owner", "ws_other"), workspaces("owner", workspaceId, "personal"),
  ]) for (const body of steps) {
    const answer = await m.step(body, grant);
    assert.ok([401, 403].includes(answer.status), `${JSON.stringify(grant)} ${body.action} ${answer.status}`);
    assert.doesNotMatch(JSON.stringify(answer), /secret/);
  }
  assert.equal(JSON.stringify(m.textOf(m.idAt("hr/pay.md"))), text);
  assert.equal(m.plane.local, SERVER);
  // The Mac cannot approve its own move, and nobody names the steps only the gateway takes.
  assert.equal((await m.request("approve", { move: "cloud", approval: APPROVAL }, { clientId: "mcp_desktop" })).status, 403);
  for (const action of ["prepare", "settle", "matches"]) assert.equal((await m.step({ action, server: "x", place: "cloud", serverId: SERVER })).status, 400);
  assert.equal(m.mark(), "mac");
});

test("held still while it is compared, then the cloud copy takes no more changes and keeps every note", async () => {
  const m = await moving();
  const items = await m.listed();
  assert.equal(await m.write("projects/a.md", "# A, again\n"), "saved");
  await m.step({ action: "hold", token: TOKEN });
  assert.equal(await m.write("projects/a.md", "late"), "refused");
  assert.equal((await m.client.write.trash({ path: "projects/a.md", scope: "private", groups: [], userId: "owner" }).catch(() => ({ ok: false }))).ok, false);
  await m.approve("mac");
  // Written after it was copied: found, never switched over.
  assert.deepEqual(await m.commit(items), { status: 409, ok: false, code: "CHANGED" });
  assert.equal(m.plane.asked.includes("local"), false);
  const again = await m.listed();
  assert.deepEqual(again.filter((item, index) => item.etag !== items[index].etag).map((item) => item.path), ["projects/a.md"]);
  assert.deepEqual(await m.commit(again), { status: 200, ok: true, name: "Team", slug: "team" });
  assert.equal(m.mark(), "mac");
  m.later(SWITCH_MS * 100);
  assert.equal(await m.write("projects/a.md", "stale tab"), "refused");
  assert.throws(() => m.raw.objects.delete(m.keyOf(m.idAt("projects/a.md"))));
  assert.equal(m.textOf(m.idAt("projects/a.md")), "# A, again\n");
  assert.equal(m.textOf(m.idAt("hr/pay.md")), "secret\n");
  // Someone taken out of the workspace meanwhile is out.
  assert.equal(m.raw.hosting.refuses("ws.write.dropGrantee"), false);
  assert.equal(m.raw.hosting.refuses("ws.apply"), false);
});

test("stopping, or a computer that goes quiet, leaves the cloud as it was", async () => {
  const m = await moving();
  await m.step({ action: "hold", token: TOKEN });
  assert.equal((await m.step({ action: "hold", token: "someone_elses_hold" })).code, "BUSY");
  assert.equal((await m.step({ action: "release", token: "someone_elses_hold" })).code, "BUSY");
  assert.equal((await m.step({ action: "release", token: TOKEN })).ok, true);
  assert.equal(await m.write("projects/a.md", "one"), "saved");
  const items = await m.listed();
  await m.step({ action: "hold", token: TOKEN });
  m.later(HOLD_MS + 1);
  assert.equal(await m.write("projects/a.md", "two"), "saved");
  await m.approve("mac");
  assert.equal((await m.commit(items)).code, "HOLD_LOST");
  assert.equal(m.plane.local, null);
});

test("a switch the control plane refuses gives the cloud back at once", async () => {
  const m = await moving();
  const items = await m.listed();
  await m.step({ action: "hold", token: TOKEN });
  const answer = await m.commit(items); // Never approved.
  assert.deepEqual(answer, { status: 409, ok: false, code: "NOT_SWITCHED", message: "Approve the move again in the app." });
  assert.equal(m.mark(), "cloud");
  assert.equal(await m.write("projects/a.md", "still here"), "saved");
});

test("a lost answer is asked again, and neither side takes a write the other might miss", async () => {
  for (const [lost, landed] of [["lost before", false], ["lost after", true]]) {
    const m = await moving();
    const items = await m.listed();
    await m.step({ action: "hold", token: TOKEN });
    await m.approve("mac");
    m.plane.answers = lost;
    assert.equal((await m.commit(items)).status, 503);
    assert.equal(m.mark(), "switching");
    m.plane.answers = "yes";
    // The hold's own time runs out and the cloud still does not open itself.
    m.later(HOLD_MS + 1);
    assert.equal(await m.write("projects/a.md", "too soon"), "refused");
    assert.equal((await m.step({ action: "release", token: TOKEN })).code, "SWITCHING");
    // The same Mac asks again; another one may not.
    assert.equal((await m.commit(items, { serverId: OTHER })).code, "BUSY");
    assert.equal((await m.commit(items)).ok, true);
    assert.equal(m.mark(), "mac");
    assert.equal(m.plane.asked.filter((asked) => asked === "local").length, 2, String(landed));
  }
});

test("a switch nobody came back for is settled by what the control plane says, not by the clock", async () => {
  const sealed = `v1.${"a".repeat(20)}.${"b".repeat(20)}`;
  const keep = async (m) => m.raw.hosting.takesBinding() && m.raw.binding.put({ sealed, at: Date.now(), epoch: m.raw.binding.get().epoch }).kept;
  for (const landed of [false, true]) {
    const m = await moving();
    const items = await m.listed();
    await m.step({ action: "hold", token: TOKEN });
    await m.approve("mac");
    assert.equal(await keep(m), true);
    m.plane.answers = landed ? "lost after" : "lost before";
    await m.commit(items);
    m.plane.answers = "yes";
    // A kept binding would open the backup: gone, and none that may have been read just before is taken.
    assert.equal(m.raw.binding.get().sealed, null);
    assert.equal(await keep(m), false);
    m.later(SWITCH_MS + 1);
    assert.equal(await m.write("projects/a.md", "by the clock"), "refused");
    const released = await m.step({ action: "release", token: TOKEN });
    assert.equal(released.ok === true, !landed);
    assert.equal(await m.write("projects/a.md", "now"), landed ? "refused" : "saved");
  }
  // Without the Mac at all: the control plane hands out a binding only for a workspace it says is here.
  const m = await moving();
  const items = await m.listed();
  await m.step({ action: "hold", token: TOKEN });
  await m.approve("mac");
  m.plane.answers = "lost before";
  await m.commit(items);
  m.later(SWITCH_MS + 1);
  assert.equal(await keep(m), true);
  assert.equal(await m.write("projects/a.md", "open again"), "saved");
});

test("coming back: what changed on the computer lands with its history, a deleted note goes to the trash, the rest is untouched", async () => {
  const m = await moving({ "projects/a.md": "# A\n", "projects/b.md": "# B\n", "projects/gone.md": "bye\n", "projects/same.md": "same\n", "hr/pay.md": "secret\n" });
  await m.save("projects/a.md", "# A two\n");
  const items = await m.toMac();
  const id = (path) => items.find((item) => item.path === path).id;
  const history = m.raw.objects.list({ prefix: ".context/collaboration/" }).objects.length;
  const { results } = await m.apply([
    { op: "text", id: id("projects/a.md"), expected: etag("# A two\n"), text: "# A three\n" },
    { op: "text", id: id("projects/b.md"), expected: etag("not what is here"), text: "over it" },
    { op: "move", id: id("projects/b.md"), path: "projects/renamed.md" },
    { op: "trash", id: id("projects/gone.md") },
    { op: "folder", path: "projects/new/deep" },
    { op: "create", id: NEW(1), path: "projects/new/deep/n.md", text: "new\n" },
    { op: "create", id: NEW(2), path: "projects/mine.md", text: "mine\n", team: false },
    { op: "create", id: NEW(1), path: "projects/twice.md", text: "x" },
    { op: "create", id: NEW(3), path: ".context/trash/x.md", text: "x" },
    { op: "move", id: NEW(77), path: "projects/x.md" }, { op: "erase", id: id("projects/a.md") }, null,
  ]);
  assert.deepEqual(results.map((result) => result.ok || result.code), [true, "CHANGED", true, true, true, true, true, "HELD", "BAD_CALL", "NOT_FOUND", "BAD_CALL", "BAD_CALL"]);
  assert.ok(m.raw.objects.list({ prefix: ".context/collaboration/" }).objects.length >= history);
  assert.equal(m.textOf(id("projects/gone.md")), "bye\n");
  assert.match(m.pathOf(id("projects/gone.md")), /^\.context\/trash\/.+\/projects\/gone\.md$/);
  // Still the Mac's: nobody else may write here yet.
  assert.equal(await m.write("projects/same.md", "x"), "refused");

  const now = await m.listed();
  assert.equal(now.find((item) => item.path === "projects/mine.md").team, false, "closed on the computer, closed here");
  assert.equal(now.find((item) => item.path === "projects/new/deep/n.md").team, false, "made on the computer, closed even in a folder the team reads");
  const local = now;
  assert.equal((await m.back(local.map((item) => (item.path === "projects/a.md" ? { ...item, etag: etag("other") } : item)))).code, "CHANGED");
  assert.equal((await m.back(local)).code, "NOT_SWITCHED"); // Not approved.
  assert.equal(m.mark(), "mac");
  await m.approve("cloud");
  assert.equal((await m.back(local)).ok, true);
  assert.equal(m.mark(), "cloud");
  assert.equal(m.plane.local, null);
  assert.equal(await m.write("projects/a.md", "typed in the cloud"), "saved");
  // Said again after its answer was lost.
  assert.equal((await m.back(local)).ok, true);
});

test("another computer cannot bring the backup up to date or take it over", async () => {
  const m = await moving();
  const items = await m.toMac();
  assert.equal((await m.apply([{ op: "trash", id: items.at(-1).id }], { serverId: OTHER })).code, "ANOTHER_MAC");
  await m.approve("cloud");
  assert.equal((await m.back(items, { serverId: OTHER })).code, "ANOTHER_MAC");
  assert.equal((await m.step({ action: "hold", token: TOKEN })).code, "ALREADY_LOCAL");
  // Nor may anyone write a move in before there is one.
  const fresh = await moving();
  assert.equal((await fresh.apply([{ op: "trash", id: fresh.idAt("projects/a.md") }])).code, "ANOTHER_MAC");
});

test("a note that was never on the computer is left alone when it comes back", async () => {
  const m = await moving();
  const items = await m.toMac();
  await m.raw.hosting.during(() => m.add("projects/filed.md", "filed meanwhile"));
  await m.approve("cloud");
  assert.equal((await m.back(items)).ok, true);
  assert.equal(m.textOf(m.idAt("projects/filed.md")), "filed meanwhile");
});

/** The same three lines are in `engine/src/moves.rs`: the two sides must agree to the letter. */
test("the digest is the computer engine's own", () => {
  const items = [
    { id: "0190a000-0000-7000-8000-00000000000a", path: "team/one.md", kind: "note", etag: etag("one"), team: true },
    { id: "f1", path: "team", kind: "folder", team: true },
    { id: "0190a000-0000-7000-8000-00000000000b", path: "two.md", kind: "note", etag: etag("é\u{1F600}"), team: false },
  ];
  assert.equal(etag("one"), "7692c3ad3540bb803c020b3aee66cd88");
  assert.equal(digestOf(items), "aa311253b9e72907ba8c8b42e44ba668");
  assert.equal(digestOf(items, { access: false }), "4a9b32ebbf673f567381bf5a8f152e6c");
});

test("what was private on the computer stays private wherever it was moved to", async () => {
  const m = await moving({ "projects/a.md": "# A\n", "hr/pay.md": "secret\n", "hr/deep/more.md": "secret\n" });
  const items = await m.toMac();
  const id = (path) => items.find((item) => item.path === path).id;
  const { results } = await m.apply([{ op: "move", id: id("hr/pay.md"), path: "projects/pay.md" }, { op: "move", id: id("hr/deep"), path: "projects/deep" }]);
  assert.deepEqual(results, [{ ok: true }, { ok: true }]);
  const now = await m.listed();
  assert.equal(now.find((item) => item.path === "projects/pay.md").team, false);
  assert.equal(now.find((item) => item.path === "projects/deep/more.md").team, false);
  // Put in a folder made private on the Mac, which the cloud has no rule for: closed by itself.
  assert.equal(now.find((item) => item.path === "projects/a.md").team, true);
  assert.deepEqual((await m.apply([{ op: "close", id: id("projects/a.md") }, { op: "close", id: NEW(5) }])).results, [{ ok: true }, { ok: false, code: "NOT_FOUND" }]);
  assert.equal((await m.listed()).find((item) => item.path === "projects/a.md").team, false);
});
