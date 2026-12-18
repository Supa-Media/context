import test from "node:test";
import assert from "node:assert/strict";
import { isLegacyGateway } from "./legacy-auth.mjs";
import { useScopedAuth } from "../../../scripts/preview-do-route.mjs";

const marker = { type: "plain_text", name: "POOL_AUTH", text: "v1" };

test("a gateway with no POOL_AUTH marker is legacy: the throw useScopedAuth gives is the one the deploy now avoids by recreating", () => {
  const bindings = [{ type: "plain_text", name: "OTHER", text: "x" }];
  assert.equal(isLegacyGateway(bindings), true);
  assert.throws(() => useScopedAuth({ existing: { bindings } }), /requires migration/);
});

test("a gateway with the marker is current and is not recreated", () => {
  assert.equal(isLegacyGateway([marker]), false);
  assert.equal(useScopedAuth({ existing: { bindings: [marker] } }), true);
});

test("an unreadable binding list is an error, never legacy", () => {
  assert.throws(() => isLegacyGateway(undefined), /Incomplete/);
});
