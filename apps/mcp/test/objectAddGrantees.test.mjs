// `objectFirstAddGrantees` (src/store/objectAccess.js): people added to a row's list by handle or address, written in the
// workspace object first (`ws.write.access` with `mode: "add"`), with a handle the object has not been told resolved
// by the control plane once (`resolveHandles`) and the answer sent back with the write. Proves: a cached handle is one
// object call; RESOLVE then resolved is two object calls; a handle nobody holds is GRANTEE_NOT_FOUND with nothing more
// written; NOT_READY is asked again, never answered as done; a non-owner, a no-write caller or a mixed
// entry never reaches the object; a malformed address is refused, a valid one is lower-cased; a throwing
// client refuses the change and logs no path or handle.
import assert from "node:assert/strict";
import { test } from "node:test";

import { objectFirstAddGrantees } from "../src/store/objectAccess.js";
import { StorageUnavailable } from "../src/store/factory.js";

const WS = "w1";
const ACTOR = { userId: "u1", clientId: "client-1" };
const PATH = "projects/plan.md";

/** The object's client: `answers` is a queue of what `ws.write.access` returns (or an Error to throw), in call order. */
function objectClient(...answers) {
  const asked = [];
  return {
    asked,
    write: {
      access: async (fields) => {
        asked.push(structuredClone(fields));
        const next = answers.shift();
        if (next instanceof Error) throw next;
        return next;
      },
    },
  };
}

/** The control plane's `resolveHandles`: `resolved` is what it answers, `[{handle, grantee}]`. */
function controlResolve(resolved) {
  const asked = [];
  const resolveHandles = async (handles) => {
    asked.push(handles);
    return { ok: true, resolved };
  };
  return { asked, resolveHandles };
}

// A resolver is always passed by default: with none, every change is refused to be tried again, which would make the
// cases below pass for the wrong reason.
const wire = ({ client, role = "owner", canWrite = true, resolve = controlResolve([]), log, workspaceKind }) =>
  objectFirstAddGrantees(resolve.resolveHandles, {
    client,
    role,
    canWrite,
    userId: ACTOR.userId,
    clientId: ACTOR.clientId,
    workspaceId: WS,
    ...(workspaceKind ? { workspaceKind } : {}),
    ...(log ? { log } : {}),
  });

test("a cached handle is one object call and no control-plane call", async () => {
  const resolve = controlResolve([]);
  const object = objectClient({ ok: true, version: 8 });
  const answer = await wire({ client: object, resolve })({ path: PATH, entries: [{ handle: "@ana", role: "view" }] });
  assert.deepEqual(answer, { ok: true, version: 8 });
  assert.deepEqual(object.asked, [
    { path: PATH, mode: "add", handles: [{ handle: "@ana", role: "view" }], actor: { role: "owner", userId: "u1", clientId: "client-1" } },
  ]);
  assert.deepEqual(resolve.asked, []);
});

test("RESOLVE, then resolved: the control plane's answer is sent back, and the second object call carries it", async () => {
  const resolve = controlResolve([{ handle: "@ana", grantee: { kind: "user", id: "user-ana" } }]);
  const object = objectClient({ ok: false, code: "RESOLVE", handles: ["@ana"] }, { ok: true, version: 9 });
  const answer = await wire({ client: object, resolve })({ path: PATH, entries: [{ handle: "@ana", role: "view" }] });
  assert.deepEqual(answer, { ok: true, version: 9 });
  assert.deepEqual(resolve.asked, [["@ana"]]);
  assert.equal(object.asked.length, 2);
  assert.equal(object.asked[0].resolved, undefined, "the first call asks without a resolution");
  assert.deepEqual(object.asked[1].resolved, [{ handle: "@ana", kind: "user", id: "user-ana" }]);
  assert.deepEqual(object.asked[1].handles, [{ handle: "@ana", role: "view" }]);
});

test("a handle nobody holds is GRANTEE_NOT_FOUND: no second object call", async () => {
  const resolve = controlResolve([{ handle: "@nobody", grantee: null }]);
  const object = objectClient({ ok: false, code: "RESOLVE", handles: ["@nobody"] });
  const answer = await wire({ client: object, resolve })({ path: PATH, entries: [{ handle: "@nobody", role: "edit" }] });
  assert.deepEqual(answer, { ok: false, code: "GRANTEE_NOT_FOUND" });
  assert.equal(object.asked.length, 1, "only the first, unresolved call");
});

test("NOT_READY from the object is asked again, never answered as done; NO_ROW is not found", async () => {
  const change = { path: PATH, entries: [{ email: "ana@example.com", role: "view" }] };
  await assert.rejects(wire({ client: objectClient({ ok: false, code: "NOT_READY" }) })(change), StorageUnavailable);
  assert.deepEqual(await wire({ client: objectClient({ ok: false, code: "NO_ROW" }) })(change), { ok: false, code: "NOT_FOUND" });
});

test("a non-owner, a caller without context:write, or a mixed entry is refused before the object", async () => {
  const cases = [
    { code: "FORBIDDEN", role: "editor", canWrite: true, entries: [{ handle: "@ana", role: "view" }] },
    { code: "FORBIDDEN", role: "owner", canWrite: false, entries: [{ handle: "@ana", role: "view" }] },
    { code: "INVALID", role: "owner", canWrite: true, entries: [{ handle: "@ana", email: "ana@example.com", role: "view" }] },
  ];
  for (const { code, role, canWrite, entries } of cases) {
    const resolve = controlResolve([]);
    const object = objectClient({ ok: true, version: 8 });
    const change = { path: PATH, entries };
    const answer = await wire({ client: object, role, canWrite, resolve })(change);
    assert.deepEqual(answer, { ok: false, code }, JSON.stringify({ role, canWrite, entries }));
    assert.deepEqual(object.asked, [], JSON.stringify({ role, canWrite, entries }));
  }
});

test("a malformed address is refused; a valid one is sent lower-cased as an email grantee", async () => {
  const badChange = { path: PATH, entries: [{ email: "not-an-email", role: "view" }] };
  const badObject = objectClient({ ok: true, version: 8 });
  assert.deepEqual(await wire({ client: badObject })(badChange), { ok: false, code: "INVALID" });
  assert.deepEqual(badObject.asked, []);

  const goodObject = objectClient({ ok: true, version: 10 });
  const answer = await wire({ client: goodObject })({ path: PATH, entries: [{ email: " Ana.Lee@Example.com ", role: "edit" }] });
  assert.deepEqual(answer, { ok: true, version: 10 });
  assert.equal(goodObject.asked.length, 1);
  assert.deepEqual(goodObject.asked[0].grantees, [{ kind: "email", id: "ana.lee@example.com", role: "edit" }]);
  assert.equal(goodObject.asked[0].handles, undefined);
});

test("a client that throws refuses the change, to be tried again, and the log carries no path or handle", async () => {
  const logged = [];
  const log = (event, fields) => logged.push({ event, fields });
  const object = objectClient(new TypeError("secret-path-x handle @secretname leaked"));
  const change = { path: "secret-path-x.md", entries: [{ handle: "@secretname", role: "view" }] };
  await assert.rejects(wire({ client: object, log })(change), StorageUnavailable);
  assert.equal(logged.length, 1);
  assert.equal(logged[0].event, "workspace_object_people_failed");
  assert.equal(logged[0].fields.error, "TypeError");
  const text = JSON.stringify(logged[0].fields);
  assert.equal(text.includes("secret-path-x"), false, text);
  assert.equal(text.includes("secretname"), false, text);
});

test("the workspace's kind goes with the add, so the object can refuse an edit grant in a person's Tex folder", async () => {
  const object = objectClient({ ok: false, code: "FORBIDDEN" }, { ok: true, version: 8 });
  const refused = await wire({ client: object, workspaceKind: "personal" })({ path: "tex/heartbeat.md", entries: [{ email: "ana@example.test", role: "edit" }] });
  assert.deepEqual(refused, { ok: false, code: "FORBIDDEN" });
  assert.equal(object.asked[0].workspaceKind, "personal");
  await wire({ client: object, workspaceKind: "shared" })({ path: "tex/heartbeat.md", entries: [{ email: "ana@example.test", role: "edit" }] });
  assert.equal(object.asked[1].workspaceKind, "shared");
});

test("a member's own address is sent as the member, and stays an address when the control plane says nothing", async () => {
  for (const [answer, sent] of [
    [{ ok: true, resolved: [{ handle: "ana@example.test", grantee: { kind: "user", id: "user-ana" } }, { handle: "cy@example.test", grantee: null }] }, [["user", "user-ana"], ["email", "cy@example.test"]]],
    [{ ok: true, resolved: [{ handle: "ana@example.test", grantee: { kind: "group", id: "group-ana" } }] }, [["email", "ana@example.test"], ["email", "cy@example.test"]]],
    [null, [["email", "ana@example.test"], ["email", "cy@example.test"]]],
  ]) {
    const calls = [];
    const client = { write: { access: async (body) => { calls.push(body); return { ok: true, version: 7 }; } } };
    const asked = [];
    const resolve = async (handles, users) => { asked.push([handles, users]); if (answer === null) throw new Error("down"); return answer; };
    const add = objectFirstAddGrantees(resolve, { client, role: "owner", canWrite: true, workspaceId: WS });
    assert.deepEqual(await add({ path: PATH, entries: [{ email: "Ana@example.test", role: "view" }, { email: "cy@example.test", role: "view" }] }), { ok: true, version: 7 });
    assert.deepEqual(asked, [[[], ["ana@example.test", "cy@example.test"]]]);
    assert.deepEqual(calls[0].grantees.map(({ kind, id }) => [kind, id]), sent);
  }
});
