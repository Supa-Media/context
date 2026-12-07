/**
 * Agent proposals, the gateway half (`src/proposals/`; `projects/projects-page-redesign/agent-proposals.md`, signed off
 * by Steve Jobs 2026-12-05; `docs/decisions/gateway-protocol/agent-proposals.md`).
 *
 * The five tests the plan says must fail if it is reversed, each named for it, and the rules around them.
 *
 * Sabotage record (temporary local edits, reverted; each one fails the named test):
 *   `holdProjectFields` no longer called from write.js           -> "an agent's write to priority under projects/ is held" fails
 *   `settleProposal`'s console check dropped                      -> "an agent cannot approve..." fails
 *   the gate run for every actor, flag or not                    -> "a person's write lands at once" fails
 *   the app's door answering `{ export: true }` with nothing          -> "export includes pending proposals" fails (and the
 *     archive's half, `apps/mobile/.../__tests__/proposalsDownload.test.ts`, fails when the file is left out)
 *   the gate holding every note under projects/, not a project's own -> "a task's status inside a project lands" fails
 *   setArea's change() reading a held write as written              -> "set_area attach says the area waits" fails
 *   the door's role check dropped (write scope alone)               -> "a view-only grantee cannot approve or decline" fails
 *   write.js comparing a held save's etag to the stored object's   -> "a held edit to a note with editing history..." fails
 * Tenant isolation is the workspace store itself (one per workspace, `docs/decisions/storage-and-credentials`): the
 * isolation test shows the store, the tool, withdraw and the app's door each find nothing of another workspace's, but
 * no local edit makes it fail, so it is not sabotage-checked.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { toolWriteNote } from "../src/tools/notes/write.js";
import { callTool } from "../src/tools/dispatch.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { PrivacyOverrides } from "../src/privacy/engine.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";
import {
  NO_ANSWER,
  PROPOSALS_PREFIX,
  PROPOSAL_TTL_MS,
  listProposals,
  proposeField,
  settleProposal,
  withdrawProposal,
} from "../src/proposals/fieldProposals.js";
import { proposalsOn } from "../src/proposals/gate.js";
import { handleProposals } from "../src/http/proposals.js";
import { ACTIONS } from "../src/tools/v2/actions.js";
import { isFlagId } from "../../../packages/shared/src/flags.cjs";

const RULE = { prefix: "projects", vis: "team" };
const NOTE = "projects/menu-costing.md";
const BEFORE = "---\nstatus: to do\npriority: 5\nowner: \"@ada\"\n---\n# Menu costing\n\nPrice every dish.\n";

const AGENT = { workspaceId: "wA", userId: "uAda", clientId: "claude", grantId: "gHermes", clientName: "Claude", flags: [] };
const OTHER_AGENT = { ...AGENT, grantId: "gOther" };

async function world(actor = AGENT, notes = []) {
  const store = withPrivacyAuthority(withServedTree(createMemoryStore()), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  await store.put(NOTE, BEFORE);
  store.actor = actor;
  return store;
}

const write = (store, args) => toolWriteNote(store, "private", [RULE], new PrivacyOverrides(), args);
const textOf = (result) => result.content.map((part) => part.text).join("\n");
const read = async (store, key) => (await (await store.get(key))?.text()) ?? null;
const etagOf = async (store, key) => (await store.get(key))?.etag;

test("launched to everyone (Dev2, 2026-12-07): the flag is gone, every agent is held but a Tex turn", () => {
  assert.equal(isFlagId("projects.agent-proposals"), false);
  assert.equal(proposalsOn(AGENT), true);
  assert.equal(proposalsOn({ ...AGENT, clientId: "context_console" }), true);
  for (const clientId of ["context_texts", "context_texts_group", "context_routines", "context_housekeeping", "context_dreams", "context_heartbeat"]) {
    assert.equal(proposalsOn({ ...AGENT, clientId }), false, clientId);
  }
  assert.equal(proposalsOn(null), false);
  assert.equal(proposalsOn(undefined), false);
  assert.equal(proposalsOn({ workspaceId: "wA", role: "owner" }), false, "an actor with no client is the gateway's own job");
});

test("an agent's write to priority under projects/ is held: the note is unchanged until a person approves", async () => {
  const store = await world();
  const etag = await etagOf(store, NOTE);
  const result = await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 3"), expected_etag: etag });
  assert.equal(result.isError, undefined, textOf(result));
  assert.match(textOf(result), /^proposed: projects\/menu-costing\.md \(nothing written/);
  assert.match(textOf(result), /proposed, waiting for a person: priority 3 \(was 5\), id p_[a-z0-9]{12}/);
  assert.match(textOf(result), /an agent cannot approve/);
  assert.equal(await read(store, NOTE), BEFORE, "the note is untouched");
  assert.equal(await etagOf(store, NOTE), etag, "nothing was written");
  const [held] = await listProposals(store);
  assert.deepEqual([held.path, held.field, held.value, held.from, held.state], [NOTE, "priority", "3", "5", "pending"]);
  assert.equal(held.proposer.grantId, "gHermes");
});

test("an agent's save that changes a held field and the body lands the body, keeping the field", async () => {
  const store = await world();
  const next = BEFORE.replace("status: to do", "status: done").replace("Price every dish.", "Price every dish twice.");
  const result = await write(store, { path: NOTE, content: next, expected_etag: await etagOf(store, NOTE) });
  assert.match(textOf(result), /^written: /, textOf(result));
  assert.match(textOf(result), /proposed, waiting for a person: status done \(was to do\)/);
  const now = await read(store, NOTE);
  assert.match(now, /status: to do/);
  assert.match(now, /Price every dish twice\./);
});

test("other fields, other folders and new notes land at once", async () => {
  const store = await world();
  const tagged = BEFORE.replace("owner: \"@ada\"", "owner: \"@ada\"\ntags: [food]");
  assert.match(textOf(await write(store, { path: NOTE, content: tagged, expected_etag: await etagOf(store, NOTE) })), /^written: /);
  await store.put("areas/kitchen.md", "---\npriority: 5\n---\n# Kitchen\n");
  assert.match(textOf(await write(store, { path: "areas/kitchen.md", content: "---\npriority: 1\n---\n# Kitchen\n", expected_etag: await etagOf(store, "areas/kitchen.md") })), /^written: /);
  assert.match(await read(store, "areas/kitchen.md"), /priority: 1/);
  assert.match(textOf(await write(store, { path: "projects/new.md", content: "---\nstatus: to do\npriority: 1\n---\n# New\n" })), /^written: /);
  assert.deepEqual(await listProposals(store), []);
});

test("an agent cannot approve or approve its own proposal: approval checks the acting identity is a person", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const [held] = await listProposals(store);
  // No tool and no action approves.
  for (const family of Object.values(ACTIONS)) for (const [name, entry] of Object.entries(family)) {
    assert.ok(!/approve|settle/.test(name), `action ${name}`);
    assert.ok(entry.tool !== "agent_proposals" || name === "withdraw", `${name} reaches agent_proposals`);
  }
  // The store refuses anything but the app's own client, whoever it says it is.
  for (const person of [{ userId: "uAda", clientId: "claude" }, { userId: "uAda", clientId: "context_texts" }, { userId: "", clientId: "context_console" }, null]) {
    assert.deepEqual(await settleProposal(store, held.id, { action: "approve", person }), { ok: false, why: "not_person" });
  }
  // And the app's door refuses an AI client's session, before anything is read.
  const asked = new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify({ id: held.id, action: "approve" }) });
  const response = await handleProposals(asked, store, { actorClientId: "claude", actorUserId: "uAda", scope: "private", scopes: ["context:read", "context:write"] });
  assert.equal(response.status, 403);
  assert.equal((await listProposals(store))[0].state, "pending");
  assert.equal(await read(store, NOTE), BEFORE);
  // An agent's call with arguments that would approve is not one: agent_proposals takes only withdraw.
  const tried = await callTool("agent_proposals", { approve: held.id }, store, "private");
  assert.equal((await listProposals(store))[0].state, "pending", textOf(tried));
});

test("a person in the app approves or declines; the decline keeps its reason", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  await write(store, { path: NOTE, content: BEFORE.replace("owner: \"@ada\"", "owner: \"@bo\"") });
  const [owner, priority] = await listProposals(store);
  const session = { actorClientId: "context_console", actorUserId: "uAda", workspaceId: "wA", role: "owner", scope: "private", scopes: ["context:read", "context:write"], grantedGroups: new Set() };
  const post = (body, who = session) => handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify(body) }), store, who);
  const listed = await (await post({ folder: "projects" })).json();
  assert.deepEqual(listed.proposals.map((each) => each.field).sort(), ["owner", "priority"]);
  // A reader cannot answer.
  assert.equal((await post({ id: priority.id, action: "approve" }, { ...session, scopes: ["context:read"] })).status, 403);
  const approved = await (await post({ id: priority.id, action: "approve" })).json();
  assert.equal(approved.status, "approved");
  const declined = await (await post({ id: owner.id, action: "decline", reason: "  Ada keeps it  " })).json();
  assert.deepEqual([declined.status, declined.proposal.reason], ["declined", "Ada keeps it"]);
  assert.equal((await post({ id: owner.id, action: "approve" })).status, 409, "answered once");
  // Approving marks it answered; the app writes the field through its own path.
  assert.equal(await read(store, NOTE), BEFORE);
});

test("a view-only grantee cannot approve or decline: answering needs edit rights, as a save does", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const [held] = await listProposals(store);
  const post = (body, who) => handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify(body) }), store, who);
  // A workspace member who can only view, and a guest with a view grant on the note: their app grant asked for write,
  // and their role leaves them none. Refused even when the session's scopes were never clamped by the role.
  const viewer = { actorClientId: "context_console", actorUserId: "uViewer", workspaceId: "wA", role: "member", scope: "team", grantScopes: ["context:read", "context:write"], scopes: ["context:read", "context:write"], grantedGroups: new Set(["@note-view-n1"]) };
  for (const who of [viewer, { ...viewer, role: "guest" }, { ...viewer, role: undefined }]) {
    for (const action of ["approve", "decline"]) assert.equal((await post({ id: held.id, action }, who)).status, 403, `${who.role} ${action}`);
  }
  // An editor can.
  assert.equal((await post({ id: held.id, action: "approve" }, { ...viewer, role: "editor" })).status, 200);
});

test("a Tex turn's write lands at once (its own release comes later), and the app's saves never pass the gate", async () => {
  const store = await world({ ...AGENT, clientId: "context_texts" });
  const result = await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 2"), expected_etag: await etagOf(store, NOTE) });
  assert.match(textOf(result), /^written: /);
  assert.match(await read(store, NOTE), /priority: 2/);
  assert.deepEqual(await listProposals(store), []);
  // The app saves a person's change through `/files/write`, which holds nothing: the gate is only on the tools' write.
  const { readFile } = await import("node:fs/promises");
  const route = await readFile(new URL("../src/live/noteWriteRoute.js", import.meta.url), "utf8");
  assert.ok(!/proposals\//.test(route), "the app's save route must not hold a person's change");
});

test("another workspace cannot read a proposal: each workspace's proposals are its own store's", async () => {
  const mine = await world();
  await write(mine, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const [held] = await listProposals(mine);
  const theirs = await world({ ...AGENT, workspaceId: "wB" });
  assert.deepEqual(await listProposals(theirs), []);
  assert.match(textOf(await callTool("agent_proposals", {}, theirs, "private")), /no proposals/);
  assert.deepEqual(await withdrawProposal(theirs, held.id, { actor: theirs.actor }), { ok: false, why: "not_found" });
  const session = { actorClientId: "context_console", actorUserId: "uAda", workspaceId: "wB", role: "owner", scope: "private", scopes: ["context:read", "context:write"], grantedGroups: new Set() };
  const response = await handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify({ id: held.id, action: "approve" }) }), theirs, session);
  assert.equal(response.status, 404);
  assert.equal((await listProposals(mine))[0].state, "pending");
});

test("export includes pending proposals: the app's door hands every record the person can see to Download as folders", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  await store.put("projects/secret.md", "---\npriority: 5\n---\n# Secret\n");
  await write(store, { path: "projects/secret.md", content: "---\npriority: 2\n---\n# Secret\n" });
  const keys = (await store.list({ prefix: PROPOSALS_PREFIX })).objects.map((o) => o.key);
  assert.equal(keys.length, 2, "kept as the workspace's own keys under .context/proposals/");
  const session = { actorClientId: "context_console", actorUserId: "uAda", workspaceId: "wA", scope: "team", scopes: ["context:read"], grantedGroups: new Set() };
  const exported = async (who) =>
    (await (await handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify({ export: true }) }), store, who)).json()).proposals;
  const all = await exported({ ...session, scope: "private" });
  assert.deepEqual(all.map((record) => [record.path, record.field, record.value, record.state]).sort(), [
    [NOTE, "priority", "1", "pending"],
    ["projects/secret.md", "priority", "2", "pending"],
  ]);
  assert.ok(!JSON.stringify(all).includes("Price every dish"), "a record holds no note text");
  // A note held back from the person is held back from their archive too.
  const held = await world(AGENT, [{ path: "projects/secret.md", visibility: "private" }]);
  await held.put("projects/secret.md", "---\npriority: 5\n---\n# Secret\n");
  await write(held, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  await write(held, { path: "projects/secret.md", content: "---\npriority: 2\n---\n# Secret\n" });
  assert.equal((await listProposals(held)).length, 2);
  const teamSees = (await (await handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify({ export: true }) }), held, session)).json()).proposals;
  assert.deepEqual(teamSees.map((record) => record.path), [NOTE]);
  // An AI client's session never reaches the export.
  const refused = await handleProposals(new Request("https://gateway.test/files/proposals", { method: "POST", body: JSON.stringify({ export: true }) }), store, { ...session, actorClientId: "claude" });
  assert.equal(refused.status, 403);
});

test("a task's status inside a project lands at once: only a project's own note is held", async () => {
  const store = await world();
  const task = "projects/menu/tasks/price-soup.md";
  const front = "projects/menu/about.md";
  await store.put(task, "---\nstatus: to do\n---\n# Price soup\n");
  await store.put(front, "---\nstatus: to do\n---\n# Menu\n");
  assert.match(textOf(await write(store, { path: task, content: "---\nstatus: done\n---\n# Price soup\n", expected_etag: await etagOf(store, task) })), /^written: /);
  assert.match(await read(store, task), /status: done/);
  assert.match(textOf(await write(store, { path: front, content: "---\nstatus: done\n---\n# Menu\n", expected_etag: await etagOf(store, front) })), /^proposed: /);
  assert.match(await read(store, front), /status: to do/);
  // A note beside the front note, and the projects folder's own index, are not projects either.
  await store.put("projects/menu/notes.md", "---\nstatus: to do\n---\n# Notes\n");
  assert.match(textOf(await write(store, { path: "projects/menu/notes.md", content: "---\nstatus: done\n---\n# Notes\n" })), /^written: /);
  assert.deepEqual((await listProposals(store)).map((record) => record.path), [front]);
});

test("set_area attach says the area waits for a person when it is held", async () => {
  const store = await world();
  await store.put("areas/kitchen/about.md", "---\narea: true\n---\n# Kitchen\n");
  await store.put("projects/menu/about.md", "---\nstatus: to do\n---\n# Menu\n");
  const said = textOf(await callTool("set_area", { area: "areas/kitchen", attach: ["projects/menu"] }, store, "private"));
  assert.doesNotMatch(said, /now serves/, said);
  assert.match(said, /waits for a person/);
  assert.match(said, /proposed, waiting for a person: area/);
  assert.doesNotMatch(await read(store, "projects/menu/about.md"), /area:/);
});

test("an agent reads and withdraws only its own proposals", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const [held] = await listProposals(store);
  const fetched = textOf(await callTool("agent_proposals", {}, store, "private"));
  assert.match(fetched, new RegExp(`${held.id} · ${NOTE} · priority 1 \\(was 5\\) · waiting for a person`));
  store.actor = OTHER_AGENT;
  assert.match(textOf(await callTool("agent_proposals", {}, store, "private")), /no proposals/);
  assert.equal((await callTool("agent_proposals", { withdraw: held.id }, store, "private")).isError, true);
  store.actor = AGENT;
  assert.match(textOf(await callTool("agent_proposals", { withdraw: held.id }, store, "private")), /^withdrawn: /);
  assert.equal((await listProposals(store))[0].state, "withdrawn");
});

test("two proposals for the same field from one agent merge, the newest winning", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const result = await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 2") });
  assert.match(textOf(result), /replacing the earlier proposal/);
  const all = await listProposals(store);
  assert.equal(all.length, 1);
  assert.deepEqual([all[0].value, all[0].from, all[0].proposer.grantId], ["2", "5", "gHermes"]);
});

test("another agent's proposal for the same field replaces the first under its own id", async () => {
  const store = await world();
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 1") });
  const [first] = await listProposals(store);
  store.actor = OTHER_AGENT;
  await write(store, { path: NOTE, content: BEFORE.replace("priority: 5", "priority: 2") });
  const pending = await listProposals(store, { state: "pending" });
  assert.equal(pending.length, 1);
  assert.notEqual(pending[0].id, first.id, "the newer agent never gets the first agent's id");
  assert.equal(pending[0].proposer.grantId, "gOther");
  const old = (await listProposals(store)).find((record) => record.id === first.id);
  assert.deepEqual([old.state, old.reason], ["declined", "Replaced by another agent's proposal"]);
});

test("deleting a held field writes nothing when nothing else changed", async () => {
  const store = await world();
  const etag = await etagOf(store, NOTE);
  const result = await write(store, { path: NOTE, content: BEFORE.replace("priority: 5\n", ""), expected_etag: etag });
  assert.match(textOf(result), /^proposed: /, textOf(result));
  assert.equal(await etagOf(store, NOTE), etag);
});

test("a proposal nobody answers in 14 days is declined with the reason No answer", async () => {
  const store = await world();
  const made = await proposeField(store, { path: NOTE, field: "status", value: "done", from: "to do", proposer: { grantId: "gHermes" }, now: 1_000 });
  assert.equal(made.record.expires_at, 1_000 + PROPOSAL_TTL_MS);
  assert.equal((await listProposals(store, { now: 1_000 + PROPOSAL_TTL_MS - 1 }))[0].state, "pending");
  const [aged] = await listProposals(store, { now: 1_000 + PROPOSAL_TTL_MS });
  assert.deepEqual([aged.state, aged.reason], ["declined", NO_ANSWER]);
  // And kept for its agent to read for 14 more days, then dropped.
  assert.equal((await listProposals(store, { now: 1_000 + 2 * PROPOSAL_TTL_MS + 1 })).length, 0);
});

test("a held edit to a note with editing history writes nothing and says so (its etag is the document's c2 version)", async () => {
  // The suite's memory store, made able to hold a note's editing history, as R2 is (`noteVersions.test.mjs`).
  const raw = createMemoryStore();
  const put = raw.put.bind(raw);
  raw.capabilities = { conditionalWrite: true, conditionalCreate: true, conditionalDelete: true };
  raw.put = async (key, value, options) => (options?.onlyIf?.absent && (await raw.get(key)) ? null : put(key, value, options));
  const store = withPrivacyAuthority(withServedTree(raw), { rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "projects", visibility: "team" }], notes: [] } });
  await store.put(NOTE, BEFORE);
  store.actor = AGENT;
  // A body change starts the note's document, so its etag is a c2 one from then on.
  const first = await callTool("write_note", { path: NOTE, edits: [{ old: "Price every dish.", new: "Price every dish today." }] }, store, "team");
  assert.match(textOf(first), /^written: /, textOf(first));
  const before = textOf(await callTool("read_note", { path: NOTE }, store, "team"));
  assert.match(before, /^etag: c2\./m);
  const result = await callTool("write_note", { path: NOTE, edits: [{ old: "priority: 5", new: "priority: 1" }] }, store, "team");
  assert.match(textOf(result), /^proposed: projects\/menu-costing\.md \(nothing written; the note is unchanged\)/, textOf(result));
  assert.doesNotMatch(textOf(result), /applied: true/);
  assert.match(textOf(result), /proposed, waiting for a person: priority 1 \(was 5\)/);
  assert.equal(/^etag: (\S+)$/m.exec(textOf(await callTool("read_note", { path: NOTE }, store, "team")))?.[1], /^etag: (\S+)$/m.exec(before)?.[1], "nothing was written");
});
