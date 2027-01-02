// A tier-only access change goes to the object's `ws.write.access` and
// nowhere else (`src/store/objectAccess.js`): what the object does not decide is refused.
//
// Sabotage, each confirmed to fail a case here: answer NOT_READY/NO_ROW as done, pass a grantee list to the object, drop the owner|editor
// check so a member reaches the object, or treat MIRROR_PENDING as ok.
import assert from "node:assert/strict";
import { test } from "node:test";

import { objectFirstSetAccess } from "../src/store/objectAccess.js";
import { StorageUnavailable } from "../src/store/factory.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";

const WS = "w1";
const CHANGE = { path: "plans/a.md", base: "team", expectedVersion: 7 };
const ACTOR = { userId: "u1", clientId: "client-1" };

/** The object's client: `answer` is what `ws.write.access` returns, or an Error to throw (unreachable). */
function objectClient(answer) {
  const asked = [];
  return {
    asked,
    write: {
      access: async (fields) => {
        asked.push(fields);
        if (answer instanceof Error) throw answer;
        return typeof answer === "function" ? answer(fields) : answer;
      },
    },
  };
}

const wire = ({ client, role = "editor", canWrite = true }) =>
  objectFirstSetAccess({ client, role, canWrite, userId: ACTOR.userId, clientId: ACTOR.clientId, workspaceId: WS });

test("an object that decides the tier answers it alone, with the version it minted", async () => {
  const object = objectClient({ ok: true, version: 12 });
  const setAccess = wire({ client: object });
  assert.deepEqual(await setAccess(CHANGE), { ok: true, version: 12 });
  assert.deepEqual(object.asked, [{ path: "plans/a.md", base: "team", expectedVersion: 7, actor: { role: "editor", userId: "u1", clientId: "client-1" } }]);
});

test("what the object did not decide is never answered as done: NO_ROW is not found, NOT_READY asks again", async () => {
  assert.deepEqual(await wire({ client: objectClient({ ok: false, code: "NO_ROW" }) })(CHANGE), { ok: false, code: "NOT_FOUND" });
  await assert.rejects(wire({ client: objectClient({ ok: false, code: "NOT_READY" }) })(CHANGE), StorageUnavailable);
});

test("an unreachable object refuses the change, to be tried again", async () => {
  await assert.rejects(wire({ client: objectClient(new Error("network")) })(CHANGE), StorageUnavailable);
  await assert.rejects(wire({ client: null })(CHANGE), StorageUnavailable);
});

test("a refusal from the object passes through with its code", async () => {
  for (const code of ["FORBIDDEN", "NOT_FOUND", "INVALID"]) {
    const answer = await wire({ client: objectClient({ ok: false, code }) })(CHANGE);
    assert.deepEqual(answer, { ok: false, code }, code);
  }
});

test("CONFLICT passes through with the object's version; setRowTier retries once without the version, on the object", async () => {
  const object = objectClient((fields) => (fields.expectedVersion === undefined ? { ok: true, version: 13 } : { ok: false, code: "CONFLICT", version: 12 }));
  const store = withPrivacyAuthority(createMemoryStore(), {
    rules: { etag: "rows-v1", accessVersion: 7, folders: [], notes: [] },
    setAccess: wire({ client: object }),
    addGrantees: async () => ({ ok: false }),
  });
  await store.rowAccess.setTier("plans/a.md", "team");
  assert.equal(object.asked.length, 2, "one CONFLICT, one retry");
  assert.equal(object.asked[0].expectedVersion, 7);
  assert.equal(object.asked[1].expectedVersion, undefined);
});

test("MIRROR_PENDING (503) is a failure code the caller can retry, never an ok", async () => {
  const answer = await wire({ client: objectClient({ ok: false, code: "MIRROR_PENDING" }) })({ ...CHANGE, base: "private" });
  assert.deepEqual(answer, { ok: false, code: "MIRROR_PENDING" });
});

test("a member, or a write without context:write, is refused before the object", async () => {
  const object = objectClient({ ok: true, version: 12 });
  const answer = await wire({ client: object, role: "member", canWrite: false })(CHANGE);
  assert.deepEqual(answer, { ok: false, code: "FORBIDDEN" });
  assert.deepEqual(object.asked, []);
});

test("a grantee list is not a tier change", async () => {
  const object = objectClient({ ok: true, version: 12 });
  assert.deepEqual(await wire({ client: object })({ ...CHANGE, grantees: [] }), { ok: false, code: "INVALID" });
  assert.deepEqual(object.asked, []);
});
