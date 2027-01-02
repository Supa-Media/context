/**
 * A rename from the app that asks the note's heading to follow (`POST /files/move`, `src/live/moveFollow.js`), through
 * the gateway's front door against a workspace object holding the note.
 *
 * 2026-12-30 (Dev2): naming a new note said "That file does not exist." and it stayed `untitled-<date>`. A rename that
 * asked for its heading went to the control plane, whose stopped copy of the tree had never heard of the note.
 *
 * Sabotage, each run and seen to fail a case here: refuse the `followHeading` key; drop the `onlyCurrent` of
 * `rewriteHeading`; drop `rowAccess.replaced`; drop the route's `store.actor`; read
 * the note with `currentAfterConflict` alone. (`headingFor`'s
 * `eligible` check is not one: the engine refuses an encrypted note too.)
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { frontDoorWorld, liveAt, post, skip, SLUG } from "./frontDoorWorld.mjs";

const ID = "0199a000-0000-7000-8000-000000000001";
const RULES = { etag: "m.1", accessVersion: 1, folders: [{ prefix: "open", visibility: "team" }], notes: [] };
const FROM = "open/untitled-2026-12-30.md";

async function world(t, body, path = FROM, scopes, { own, left = [] } = {}) {
  const puts = [];
  const posts = [];
  t.mock.method(globalThis, "fetch", async (input, init) => {
    if ((init?.method ?? input?.method) === "POST") posts.push({ url: String(input?.url ?? input), body: await new Response(init?.body ?? input?.body).text() });
    if ((init?.method ?? input?.method) !== "PUT") return new Response(null, { status: 404 });
    puts.push({ url: String(input?.url ?? input), body: await new Response(init?.body ?? input?.body).text() });
    return new Response(null, { status: 200, headers: { etag: '"b1"' } });
  });
  const rows = [{ id: "d-kept", path: "kept", kind: "folder", at: 1 }, { id: "d-open", path: "open", kind: "folder", at: 1 }, { id: ID, path, kind: "file", at: 3, storageKey: `notes/${ID}.md`, noteId: ID, etag: "e-1" }];
  const w = await frontDoorWorld({ rules: { ...RULES, notes: [...(own === undefined ? [] : [{ path, visibility: own }]), ...left] }, rows, bodies: [[`notes/${ID}.md`, body]], scopes, clientId: "context_console", backfilled: true });
  // The object decides moves once it holds the access set its rules were rendered from.
  w.object.store.access.put({ version: 1, rows: [{ token: "d-open", kind: "folder", path: "open", base: "team", grantees: [] }, { token: "d-kept", kind: "folder", path: "kept", base: "private", grantees: [] }, ...(own === undefined ? [] : [{ token: ID, kind: "file", path, base: own, grantees: [] }])], pending: [], accounts: true, sealsChats: false, moving: 0 });
  w.object.store.access.mint(1);
  return Object.assign(w, { puts, posts });
}
const rename = async (w, to, extra = { followHeading: true }, from = FROM) => {
  const response = await post(w, `/@${SLUG}/files/move`, { from, to, ...extra });
  return { status: response.status, body: await response.json() };
};
const textOf = async (w) => (await w.client.bodies.get(`notes/${ID}.md`)).text();

test("a new note takes its title as its name, in the object", { skip }, async (t) => {
  const w = await world(t, "# Interoperable context\n\n");
  const answer = await rename(w, "open/Interoperable context.md");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(liveAt(w, FROM), null);
  assert.notEqual(liveAt(w, "open/Interoperable context.md"), null);
  assert.equal(await textOf(w), "# Interoperable context\n\n");
});

test("an owner's private note at the top of the workspace is renamed there", { skip }, async (t) => {
  const from = "untitled-2026-12-30.md";
  const w = await world(t, "# Interoperable context\n\n", from, ["context:read", "context:write", "context:private"]);
  const answer = await rename(w, "Interoperable context.md", { followHeading: true }, from);
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.notEqual(liveAt(w, "Interoperable context.md"), null);
});

test("a rename from the list rewrites the heading, and answers the version it left", { skip }, async (t) => {
  const w = await world(t, "# Old name\n\nWords.\n");
  const answer = await rename(w, "open/New name.md");
  assert.equal(answer.status, 200, JSON.stringify(answer.body));
  assert.equal(await textOf(w), "# New name\n\nWords.\n");
  const read = await (await post(w, `/@${SLUG}/files/read`, { path: "open/New name.md" })).json();
  assert.equal(read.text, "# New name\n\nWords.\n");
  assert.equal(read.etag, answer.body.etag);
});

test("a rename that does not ask leaves the heading alone", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  assert.equal((await rename(w, "open/New name.md", {})).status, 200);
  assert.equal(await textOf(w), "# Old name\n");
});

test("a name that is an address keeps its heading", { skip }, async (t) => {
  const w = await world(t, "# Everything here\n", "open/notes.md");
  assert.equal((await rename(w, "open/about.md", { followHeading: true }, "open/notes.md")).status, 200);
  assert.equal(await textOf(w), "# Everything here\n");
});

test("words saved between the read and the move are never overwritten", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  const at = { path: "open/New name.md", key: `notes/${ID}.md`, noteId: ID };
  // Somebody's save lands in the object right behind the move, before the heading is written.
  const served = w.object.fetch;
  w.object.fetch = async (request) => {
    const moving = request.headers.get("x-tex-call")?.includes("ws.write.move");
    const answer = await served(request);
    if (moving) {
      const { markdown } = await w.client.collab.read({ ...at });
      const saved = await w.client.collab.replace({ ...at, expectedEtag: markdown.etag, text: "# Old names, theirs\n" });
      assert.equal(saved.served, true, JSON.stringify(saved));
    }
    return answer;
  };
  const answer = await rename(w, at.path);
  assert.equal(answer.status, 200, "the move stands");
  assert.equal(await textOf(w), "# Old names, theirs\n", "and the heading is left as it was written");
});

test("an encrypted note is renamed and never rewritten", { skip }, async (t) => {
  const body = "---\ncontext_encryption: 1\n---\n# Old name\n";
  const w = await world(t, body);
  assert.equal((await rename(w, "open/New name.md")).status, 200);
  assert.equal(await textOf(w), body);
});

const historyKeys = (w) => w.object.store.sql.exec("SELECT key FROM objects WHERE key LIKE '.context/collaboration/%'").toArray();

test("a refused rename of a note nobody has opened writes nothing", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  assert.equal((await rename(w, "open/New name.md", { followHeading: true, expectedEtag: "stale" })).status, 409);
  assert.deepEqual(historyKeys(w), []);
});

/** What the request wrote beside the note (`.context/audit/`), from the bucket's requests. */
const OWNER = ["context:read", "context:write", "context:private"];
async function recorded(t, from, to, options = {}) {
  const w = await world(t, "# Old name\n\nWords.\n", from, OWNER, options);
  const told = [];
  w.env.PRESENCE_ROOM = { idFromName: (name) => name, get: (room) => ({ fetch: async (url, init) => (told.push({ room, step: new URL(url).pathname, body: JSON.parse(init.body) }), new Response("{}")) }) };
  if (options.tool !== undefined) {
    const { result } = await (await post(w, `/@${SLUG}/mcp`, { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: options.tool, arguments: { source: from, destination: to } } })).json();
    assert.notEqual(result?.isError, true, JSON.stringify(result));
  } else {
    const answer = await rename(w, to, { followHeading: true }, from);
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  const audit = w.puts.filter(({ url }) => url.includes("/.context/audit/")).map(({ body }) => JSON.parse(body));
  const toldTree = w.posts.filter(({ url }) => url.endsWith("/gateway/tree/touch")).map(({ body }) => JSON.parse(body));
  return { audit, told, toldTree, of: (action) => audit.find((entry) => entry.action === action) };
}

test("a team note's rename is recorded for the team, as the person's, and its open editor is told", { skip }, async (t) => {
  const { of, told } = await recorded(t, "open/old name.md", "open/New name.md");
  for (const action of ["move_note", "update_note"]) {
    assert.equal(of(action)?.details.team_visible, true, action);
    assert.equal(of(action)?.actor_user_id, "uAlice", action);
  }
  assert.ok(told.some(({ body }) => body.path === "open/New name.md" || body.to === "open/New name.md"), JSON.stringify(told));
});

for (const [what, from, to, options] of [
  ["a note private by its own setting, renamed in a team folder", "open/old name.md", "open/Layoffs.md", { own: "private" }],
  ["a note of a private folder, moved into a team folder", "kept/old name.md", "open/Layoffs.md", {}],
  // A trash leaves its note's rule behind until the rules are next rendered.
  ["a private note given the name of a trashed team note", "kept/old name.md", "kept/Layoffs.md", { left: [{ path: "kept/Layoffs.md", visibility: "team" }] }],
  ["a team note moved into a private folder, onto a trashed team note's name", "open/old name.md", "kept/Layoffs.md", { left: [{ path: "kept/Layoffs.md", visibility: "team" }] }],
]) {
  test(`${what} is never recorded as the team's, and no room hears its name`, { skip }, async (t) => {
    const { of, audit, told, toldTree } = await recorded(t, from, to, options);
    assert.ok(of("move_note") && of("update_note"), "both are recorded");
    assert.ok(audit.every((entry) => entry.details.team_visible !== true), JSON.stringify(audit));
    assert.equal(of("update_note").details.visibility, "private");
    // Who is told the note went from its old name: whoever could open it there, by the rules from before the move.
    const sawIt = from.startsWith("open/") && options.own !== "private" ? "team" : "private";
    assert.equal(of("move_note").details.source_visibility, sawIt);
    assert.deepEqual(toldTree.flatMap((body) => (body.left ?? []).map((one) => [one.path, one.audiences.includes("team")])), [[from, sawIt === "team"]]);
    assert.ok(!JSON.stringify(told.filter(({ step }) => step !== "/committed").map(({ body }) => body)).includes("Layoffs"), JSON.stringify(told));
  });
}

// The same through an AI client, in a workspace whose object decides who its members are.
for (const [what, to, options, told] of [
  ["within the team's folder", "open/New name.md", {}, true],
  ["into a private folder", "kept/Layoffs.md", {}, false],
  ["onto a trashed team note's name in a private folder", "kept/Layoffs.md", { left: [{ path: "kept/Layoffs.md", visibility: "team" }] }, false],
]) {
  test(`an AI client's move of a team note ${what} is ${told ? "" : "never "}recorded as the team's`, { skip }, async (t) => {
    const { of } = await recorded(t, "open/old name.md", to, { ...options, tool: "move_note" });
    assert.equal(of("move_note")?.details.team_visible, told);
    assert.equal(of("move_note").details.source_visibility, "team");
  });
}

test("only true or false may be asked", { skip }, async (t) => {
  const w = await world(t, "# Old name\n");
  assert.equal((await rename(w, "open/New name.md", { followHeading: "yes" })).status, 400);
  assert.notEqual(liveAt(w, FROM), null);
});
