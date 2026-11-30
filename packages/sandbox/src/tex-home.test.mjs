/**
 * Whether a preview's gateway still holds Tex's live objects (`tex-home.mjs`): only its own gateway's namespaces count,
 * and only the three classes that moved to the Tex Worker.
 *
 * Sabotage record (run 2026-11-29, reverted): matching the script with `startsWith(gateway)` instead of equality made
 * "pull request 4's question is not answered by pull request 42's gateway" fail.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { MOVED_CLASSES, heldByGateway } from "./tex-home.mjs";

const namespaces = [
  { script: "context-mcp-pr42", class: "TexChat" },
  { script: "context-mcp-pr42", class: "LabJob" },
  { script: "context-mcp-pr42", class: "WorkspaceStore" },
  { script: "context-mcp-pr42", class: "CreditRest" },
  { script: "context-agent-pr42", class: "TexJob" },
  { script: "context-mcp-staging", class: "TexJob" },
];

test("a gateway made before the move holds the classes it no longer exports", () => {
  assert.deepEqual(MOVED_CLASSES, ["TexChat", "TexJob", "LabJob"]);
  assert.deepEqual(heldByGateway(namespaces, 42), ["TexChat", "LabJob"]);
});

test("pull request 4's question is not answered by pull request 42's gateway", () => {
  assert.deepEqual(heldByGateway(namespaces, 4), []);
});

test("the gateway's own classes, the Tex Worker's and another environment's never count", () => {
  assert.deepEqual(heldByGateway(namespaces.filter((entry) => !(entry.script === "context-mcp-pr42" && MOVED_CLASSES.includes(entry.class))), 42), []);
  assert.deepEqual(heldByGateway([], 42), []);
  assert.throws(() => heldByGateway(namespaces, "042"));
});
