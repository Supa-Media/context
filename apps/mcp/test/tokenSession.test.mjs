// A token that names no person's object is nobody's, and the control plane is never asked who it is
// (src/controlPlane/tokenSession.js). Without `stubSessions.mjs`, as production runs.
// Sabotage, each failing a test here: ask `/gateway/session` for such a token; answer a refresh token; import
// `answerForTests` from anywhere in `src`.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { createSessionMethods } from "../src/controlPlane/session.js";

const PERSONAL = "k17personalworkspaceidfake0000000";
const SECRET = "s".repeat(43);

function methods() {
  const posts = [];
  const asked = [];
  const sessionObjects = (_env, id) => ({ access: { session: async (hash) => (asked.push([id, hash.length]), { actorUserId: "u_made_up" }) } });
  return { posts, asked, ...createSessionMethods({ post: async (path) => (posts.push(path), { session: { actorUserId: "u_convex" } }), required: (value, key) => value[key], env: {}, sessionObjects }) };
}

test("a token from before objects, a made-up one and a refresh token are nobody's, and nobody is asked", async () => {
  const world = methods();
  for (const token of [`cat_${SECRET}`, `cxh_${SECRET}`, `crt_${SECRET}`, `crt1.${PERSONAL}.${SECRET}`, "made up", "", `cat1.${PERSONAL}`]) {
    assert.equal(await world.resolveSession(token, { kind: "header" }), null, token);
  }
  assert.deepEqual([world.posts, world.asked], [[], []]);
});

test("a token that names a person's object is answered there, and the control plane is not asked", async () => {
  const world = methods();
  assert.deepEqual(await world.resolveSession(`cat1.${PERSONAL}.${SECRET}`), { actorUserId: "u_made_up" });
  assert.deepEqual([world.posts, world.asked], [[], [[PERSONAL, 64]]]);
});

test("ATTACK: no gateway code sets the tests' answer", () => {
  const src = new URL("../src/", import.meta.url).pathname;
  const naming = readdirSync(src, { recursive: true })
    .filter((name) => /\.(js|mjs|cjs|ts)$/.test(name) && readFileSync(join(src, name), "utf8").includes("answerForTests"));
  assert.deepEqual(naming, [join("controlPlane", "tokenSession.js")]);
});
