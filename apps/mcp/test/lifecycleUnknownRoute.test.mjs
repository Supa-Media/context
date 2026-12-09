/**
 * `POST /files/lifecycle-unknown` (`src/http/lifecycleUnknownRoute.js`): a project's Status section reads which open
 * lifecycle steps wait on a name with no inbox (SUPA-201), through the workspace object at the session's own
 * clearance. The Context app only, and only for the session's own workspace, checked before any object is asked.
 *
 * ## Sabotage record
 *
 * Dropping the workspace check fails "another workspace's id is refused before any object is asked". Dropping the
 * client check fails "an AI client is refused". Dropping the path filter fails "path narrows the answer to one sheet".
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { LIFECYCLE_UNKNOWN_PATH, handleLifecycleUnknown } from "../src/http/lifecycleUnknownRoute.js";
import { APP_ROUTES } from "../src/http/appRoutes.js";

const FOUND = [
  { path: "projects/harbor/lifecycle.csv", step: "brief", stepName: "Write the brief", name: "Grace" },
  { path: "projects/newsletter/lifecycle.csv", step: "qa", stepName: "QA", name: "Grace" },
];
const session = (over = {}) => ({ actorClientId: "context_console", workspaceId: "ws-a", role: "member", ...over });
const post = (body) => new Request(`https://mcp.example.com/@acme${LIFECYCLE_UNKNOWN_PATH}`, { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) });
function store(found = FOUND) {
  const asked = [];
  return { asked, objectBots: { lifecycleUnknown: async () => (asked.push(1), found.map((each) => ({ ...each, extra: "never sent" }))) } };
}

test("the app reads the names with no inbox for its own workspace", async () => {
  const response = await handleLifecycleUnknown(post({ workspaceId: "ws-a" }), store(), session());
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { served: true, unknown: FOUND });
  assert.equal(APP_ROUTES.get(LIFECYCLE_UNKNOWN_PATH), handleLifecycleUnknown);
});

test("path narrows the answer to one sheet", async () => {
  const response = await handleLifecycleUnknown(post({ workspaceId: "ws-a", path: "projects/newsletter/lifecycle.csv" }), store(), session());
  assert.deepEqual(await response.json(), { served: true, unknown: [FOUND[1]] });
});

test("another workspace's id is refused before any object is asked", async () => {
  const s = store();
  const response = await handleLifecycleUnknown(post({ workspaceId: "ws-b" }), s, session());
  assert.equal(response.status, 409);
  assert.equal(s.asked.length, 0);
});

test("an AI client is refused", async () => {
  const s = store();
  const response = await handleLifecycleUnknown(post({ workspaceId: "ws-a" }), s, session({ actorClientId: "some-ai" }));
  assert.equal(response.status, 403);
  assert.equal(s.asked.length, 0);
});

test("a GET, a body with other keys or no id, and a workspace not on its object", async () => {
  assert.equal((await handleLifecycleUnknown(new Request("https://x/files/lifecycle-unknown"), store(), session())).status, 405);
  for (const body of [{ workspaceId: "ws-a", run: "x" }, { workspaceId: "ws-a", path: "" }, {}, "not json", { workspaceId: 3 }]) {
    assert.equal((await handleLifecycleUnknown(post(body), store(), session())).status, 400, JSON.stringify(body));
  }
  assert.deepEqual(await (await handleLifecycleUnknown(post({ workspaceId: "ws-a" }), {}, session())).json(), { served: false });
});
