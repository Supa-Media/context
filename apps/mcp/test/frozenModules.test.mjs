/**
 * The chat home's frozen-modules store (`src/texStore/frozen.js`): per chat and
 * step, one day's words of the rarely-changing prompt modules, kept beside the
 * chat's ledger in its own home. A cache, never a copy of record: one row per
 * chat and step, readable for two days, shaped on the way in and out, and wiped
 * with the ledger.
 *
 * Sabotage: drop the `at >= ?` freshness bound in `get` and "stale" fails; drop
 * the size check in `put` and the oversize refusal fails.
 */
import "./gatewayConnected.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { texFrozen, FROZEN_FRESH_MS } from "../src/texStore/frozen.js";
import { TexObjectRefused } from "../src/texStore/objects.js";
import { durableSql } from "./texStoreFixture.mjs";

const NOW = Date.UTC(2026, 10, 20, 15, 0, 0);

test("the chat's home keeps one day's words per step, fresh for two days, wiped with the ledger", () => {
  let now = NOW;
  const store = texFrozen(durableSql(), { now: () => now });
  store.put("texts", "fd", { day: "2026-11-20", modules: { "context/aboutMe": "x", bad: 3 } });
  assert.deepEqual(store.get("texts", "fd"), { day: "2026-11-20", modules: { "context/aboutMe": "x" } });
  assert.equal(store.get("texts", "job"), null, "another step's");
  assert.equal(store.get("other", "fd"), null, "another chat's");
  assert.throws(() => store.put("texts", "fd", { day: "today", modules: {} }), TexObjectRefused);
  assert.throws(() => store.put("texts", "FD!", { day: "2026-11-20", modules: {} }), TexObjectRefused);
  assert.throws(() => store.put("texts", "fd", { day: "2026-11-20", modules: { a: "x".repeat(1_100_000) } }), TexObjectRefused);
  now += FROZEN_FRESH_MS + 1;
  assert.equal(store.get("texts", "fd"), null, "stale");
  now = NOW;
  store.put("texts", "fd", { day: "2026-11-20", modules: {} });
  store.wipe();
  assert.equal(store.get("texts", "fd"), null);
});
