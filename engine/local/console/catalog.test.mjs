import assert from "node:assert/strict";
import { test } from "node:test";
import { localContexts, selectWorkspace } from "./catalog.mjs";

const local = { id: "device", name: "Example" };
const hosted = { id: "ws_a", name: "Example", slug: "example" };
const spaces = [local, hosted];

test("an existing handle wins over a look-alike device workspace", () => {
  assert.deepEqual(localContexts(spaces).map((c) => c.slug), ["example-2", "example"]);
  assert.equal(selectWorkspace(spaces, hosted.id), hosted);
  assert.equal(selectWorkspace(spaces, hosted.id, local.id), local);
  assert.equal(selectWorkspace(spaces), local);
});
