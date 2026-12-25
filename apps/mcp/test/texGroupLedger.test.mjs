import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { texGroupLedgerAction } from "../src/tools/texGroupLedger.js";
import { TEXTS_CLIENT_ID } from "../../../packages/shared/src/texContract/texClients.cjs";

const key = "a".repeat(64), other = "b".repeat(64), member = "c".repeat(32);
const session = { actorClientId: TEXTS_CLIENT_ID, accessToken: "fake-token", workspaceId: "fake-workspace" };
const join = Date.UTC(2026, 0, 2);
const snapshot = { kind: "step", step: "members", at: join, output: { snap: "s1", part: 0, of: 1, started: join - 1000, members: { [member]: [[join, null]] }, releases: [] } };
const before = { kind: "text", at: join - 1, text: "private before join" };
const after = { kind: "text", at: join + 1, text: "visible after join" };
function fixture(groups = [{ key }]) {
  const opened = [], reads = [], writes = [];
  return { opened, reads, writes, controlPlane: { async texterGroups(token, workspace) { assert.equal(token, session.accessToken); assert.equal(workspace, session.workspaceId); return groups; } },
    ledgerOf(owner) { opened.push(owner); return { async read(chat, options) { reads.push({ chat, options }); return { entries: options?.kinds?.includes("step") ? [snapshot] : [before, after] }; }, async append(...args) { writes.push(args); } }; } };
}
test("a current member reads only sealed group history without writes", async () => {
  const d = fixture();
  const result = await texGroupLedgerAction({ op: "read", chat: key }, session, d);
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.value.entries, [after]);
  assert.deepEqual(d.opened, [{ chat: key }]);
  assert.equal(d.writes.length, 0);
});
test("a supplied key, former member, other client, and writes are refused before opening", async () => {
  for (const [args, who, d] of [
    [{ op: "read", chat: other }, session, fixture()],
    [{ op: "read", chat: key }, session, fixture([])],
    [{ op: "read", chat: key }, { ...session, actorClientId: "other" }, fixture()],
    [{ op: "append", chat: key }, session, fixture()],
  ]) {
    assert.equal((await texGroupLedgerAction(args, who, d)).isError, true);
    assert.deepEqual(d.opened, []);
    assert.deepEqual(d.writes, []);
  }
});
