/**
 * What works on the account behind a mailbox (`controlPlane/mailHealth.js` `readMailHealth`): the products part
 * reaches Tex as known product names and booleans only, and an older control plane that sends none adds nothing.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { createMailHealthMethods } from "../src/controlPlane/mailHealth.js";

const read = (mailbox) => createMailHealthMethods({ post: async () => ({ mailboxes: [mailbox] }) }).readMailHealth("t", "w");
const base = { address: "ada@example.invalid", state: "needs_reconnect", lastSyncedAt: null, tell: true };

test("a mailbox's products pass: what works, what Google left out, what the last reconnect left out", async () => {
  const products = { works: ["gmail", "chat"], leftOut: ["calendar"], needsAiAccess: [], lastReconnectLeftOut: [{ product: "gmail", reads: true }] };
  const [one] = await read({ ...base, products });
  assert.deepEqual(one.products, products);
});

test("an unknown product, an odd field or a non-boolean is dropped, and no products part adds nothing", async () => {
  const [odd] = await read({
    ...base,
    products: { works: ["gmail", "drive", 3], leftOut: "calendar", lastReconnectLeftOut: [{ product: "x", reads: true }, { product: "chat", reads: "yes", note: "hi" }], extra: ["gmail"] },
  });
  assert.deepEqual(odd.products, { works: ["gmail"], leftOut: [], needsAiAccess: [], lastReconnectLeftOut: [{ product: "chat", reads: false }] });
  const [none] = await read(base);
  assert.equal("products" in none, false);
});
