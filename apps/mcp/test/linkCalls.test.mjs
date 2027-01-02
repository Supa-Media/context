/**
 * Which sign-in an agent's link calls are made for (`src/http/linkCalls.js`): the object knows who owns the workspace,
 * and only the gateway knows that this sign-in may not write, sees no private note, is a group chat's, or is a Lab test.
 *
 * Sabotage, each confirmed to fail a case here: drop the scope check; drop `homeOnly`; let a test turn through; answer
 * an object that could not say as "no links"; put a hidden title in the address.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { linkCalls } from "../src/http/linkCalls.js";
import { LAB_SANDBOX_KEY } from "../src/labSandbox/policy.js";

const HERE = { workspaceId: "wsA", slug: "nora", role: "owner" };
const SESSION = { workspaceId: "wsA", actorUserId: "u-nora", scopes: ["context:read", "context:write", "context:private"], workspaces: [HERE] };
const LINK = { shareId: "s1", token: "cst1.wsA.secret", audience: "anyone", recipient: null, entryKind: "note", entryPath: "plans/q1.md", title: "Q1 plan", showTitle: true, slug: null, collecting: false, collected: 0, cap: 500, createdAt: 1 };

function world(answer = (op, said) => ({ carried: true, ok: true, made: true, link: { ...LINK, slug: said.slug ?? null }, links: [LINK] }), more = {}) {
  const asked = [];
  const env = {
    APP_ORIGIN: "https://app.test",
    WORKSPACE_STORE: {
      idFromName: (name) => name,
      get: (name) => ({
        async fetch(request) {
          const { op } = JSON.parse(decodeURIComponent(request.headers.get("x-tex-call")));
          const said = JSON.parse(await request.text());
          asked.push({ name, op, ...said });
          return Response.json(answer(op, said));
        },
      }),
    },
    ...more,
  };
  return { env, asked };
}

test("a link is made, listed and taken back as the signed-in person, in their workspace's own object", async () => {
  const w = world();
  const calls = linkCalls(SESSION, w.env);
  const made = await calls.create({ path: "plans/q1.md", audience: "anyone", short: " Plan ", mode: "collect", collectCap: 7, titleInPreview: true });
  assert.deepEqual([made.link.url, made.link.shortUrl, made.shortRefused], ["https://app.test/s/Q1-plan-cst1.wsA.secret", "https://app.test/@nora/plan", null]);
  assert.equal((await calls.list()).length, 1);
  assert.equal(await calls.revoke("s1"), true);
  assert.ok(w.asked.every(({ name, by }) => name === "workspace:wsA" && by === "u-nora"));
  assert.deepEqual(w.asked[0].link, { path: "plans/q1.md", audience: "anyone", showTitle: true, collect: true, cap: 7 });
  assert.equal(w.asked[1].slug, "plan");
});

test("a sign-in that is not the owner's whole one asks the object nothing", async () => {
  const sessions = {
    "no write": { ...SESSION, scopes: ["context:read", "context:private"] },
    "no private": { ...SESSION, scopes: ["context:read", "context:write"] },
    "an editor": { ...SESSION, workspaces: [{ ...HERE, role: "editor" }] },
    "a chat's home": { ...SESSION, workspaces: [{ ...HERE, homeOnly: true }] },
    "a setup row": { ...SESSION, workspaces: [{ ...HERE, setupOnly: true }] },
    "another workspace's owner": { ...SESSION, workspaces: [{ ...HERE, workspaceId: "wsB" }] },
    "a bot's helper": { ...SESSION, helper: { helperId: "hlp_1" } },
    "a seat run": { ...SESSION, seatRun: { workspaceId: "wsA" } },
    "a job on a computer": { ...SESSION, actorClientId: "context_tex_machine_run" },
    "nobody": { ...SESSION, actorUserId: undefined },
  };
  for (const [who, session] of Object.entries(sessions)) {
    const w = world();
    const calls = linkCalls(session, w.env);
    assert.deepEqual([await calls.create({ path: "plans/q1.md", audience: "anyone" }), await calls.list(), await calls.revoke("s1")], [null, null, false], who);
    assert.deepEqual(w.asked, [], who);
  }
});

test("a Lab test turn makes and ends no real link, and a shared test chat is told of none", async () => {
  const w = world(undefined, { [LAB_SANDBOX_KEY]: { record() {} } });
  const calls = linkCalls(SESSION, w.env);
  assert.equal(await calls.create({ path: "plans/q1.md", audience: "anyone" }), null);
  assert.equal(await calls.revoke("s1"), false);
  assert.deepEqual(w.asked, []);
  assert.equal((await calls.list()).length, 1, "the person's own test chat reads");
  const shared = world(undefined, { [LAB_SANDBOX_KEY]: { record() {}, noNotes: true } });
  assert.equal(await linkCalls(SESSION, shared.env).list(), null);
  assert.deepEqual(shared.asked, []);
});

test("links that cannot be reached are never an answer about them", async () => {
  const calls = linkCalls(SESSION, world(() => ({ carried: false })).env);
  for (const ask of [() => calls.list(), () => calls.revoke("s1"), () => calls.create({ path: "plans/q1.md", audience: "anyone" })]) await assert.rejects(ask, /cannot be reached/);
});

test("an owner hears why, and a title they hid is not in the address", async () => {
  const refused = async (code) => await linkCalls(SESSION, world(() => ({ carried: true, ok: false, code })).env).create({ path: "plans/q1.md", audience: "anyone" });
  assert.match((await refused("encrypted")).refused, /encrypted/);
  assert.equal(await refused("something_new"), null);
  const told = linkCalls(SESSION, world(() => ({ carried: true, ok: true, links: [{ ...LINK, showTitle: false }, { ...LINK, audience: "named", recipient: "@lk" }] })).env);
  const [hidden, named] = await told.list();
  assert.equal(hidden.url, "https://app.test/s/cst1.wsA.secret");
  assert.equal(named.audience, "@lk, signed in");
  const taken = linkCalls(SESSION, world((op, said) => (said.kind === "name" ? { carried: true, ok: false, code: "taken" } : { carried: true, ok: true, link: LINK })).env);
  const made = await taken.create({ path: "plans/q1.md", audience: "anyone", short: "plan" });
  assert.match(made.shortRefused, /already points at another link/);
  assert.equal(made.link.shortUrl, null);
});
