/**
 * Writes are capped per isolate (`src/tools/session.js`, `projects/context-mcp-memory`, 2026-12-05): past the cap a
 * write waits its turn before it starts, holding almost nothing, so the isolate's memory limit can't take every
 * request in it down. A write never waits part way.
 *
 * Sabotage record (temporary local edit, reverted): writes sent straight to `dispatch()`; the "the rest wait" check fails.
 */

import "./gatewayConnected.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";

import { callToolForSession, WRITES_IN_FLIGHT, writesInFlight } from "../src/tools/session.js";
import { withPrivacyAuthority } from "../src/store/privacyAuthority.js";
import { createMemoryStore } from "./gmailSync/fixtures.mjs";
import { withServedTree } from "./servedTree.mjs";

test("past the cap a write waits for its turn, and every write lands once others finish", async () => {
  let open;
  const gate = new Promise((resolve) => (open = resolve));
  const base = createMemoryStore();
  const put = base.put.bind(base);
  base.put = async (key, ...rest) => {
    if (key.startsWith("areas/")) await gate;
    return put(key, ...rest);
  };
  const store = withPrivacyAuthority(withServedTree(base), {
    rules: { etag: "rows-v1", accessVersion: 1, folders: [{ prefix: "areas", visibility: "team" }], notes: [] },
    async setAccess(change) {
      return { ok: true, version: (change.expectedVersion ?? 1) + 1 };
    },
  });
  const session = { scope: "team", workspaceId: "ws_cap", workspaceSlug: "cap", workspaceKind: "shared", role: "editor", grantedGroups: new Set(), actorClientId: "some-client", scopes: ["context:read", "context:write"] };
  const calls = Array.from({ length: WRITES_IN_FLIGHT + 1 }, (_, index) =>
    callToolForSession({ name: "write_note", arguments: { path: `areas/n${index}.md`, content: `# N${index}\n` } }, store, session)
  );
  for (let tick = 0; tick < 50 && writesInFlight().waiting === 0; tick += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.deepEqual(writesInFlight(), { running: WRITES_IN_FLIGHT, waiting: 1 });
  open();
  const answers = await Promise.all(calls);
  for (const answer of answers) assert.notEqual(answer.isError, true, JSON.stringify(answer).slice(0, 300));
  assert.deepEqual(writesInFlight(), { running: 0, waiting: 0 });
});
