/** A workspace's notes are in its own object, and nothing in the gateway reads or writes them any other way. */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { StorageUnavailable, storeForBinding } from "../src/store/factory.js";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "..", "src");
const files = readdirSync(SRC, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name.endsWith(".js"))
  .map((entry) => relative(SRC, join(entry.parentPath, entry.name)))
  .filter((name) => !name.startsWith("workspaceStore"));
const naming = (pattern) => files.filter((name) => pattern.test(readFileSync(join(SRC, name), "utf8")));

const binding = (more) => ({
  workspaceId: "ws-made-up", status: "active", provider: "r2", endpoint: "https://s3.example.invalid", bucket: "made-up", accessKeyId: "made-up", secretAccessKey: "made-up",
  capabilities: { conditionalWrite: true, conditionalCreate: true }, ...more,
});

test("a binding that names any home but the object is refused, and the object is never asked", () => {
  for (const notesHome of [undefined, null, "bucket", "dual", "somewhere"]) {
    let asked = 0;
    const open = () => storeForBinding(binding(notesHome === undefined ? {} : { notesHome }), {}, { workspaceStore: () => { asked += 1; return null; } });
    assert.throws(open, StorageUnavailable, String(notesHome));
    assert.equal(asked, 0, String(notesHome));
  }
});

test("a caller that only wants the bucket, and passes no way to the object, still gets it", () => {
  assert.equal(typeof storeForBinding(binding({}), {}, {}).put, "function");
});

test("no code outside the object itself knows of another home", () => {
  assert.ok(files.length > 300, "the source was read");
  assert.deepEqual(naming(/\bHOMES\.(?:DUAL|BUCKET)\b|["']dual["']/), []);
});

test("the control plane's old answers are not asked for: the listing, a row's tier, a row's people", () => {
  assert.deepEqual(naming(/readTreeManifest|gateway\/tree\/manifest|controlSetAccess|controlAddGrantees|op: "(?:setAccess|addGrantees)"/), []);
});

test("who an @name is, and who a move would open something to, are still asked of the control plane", () => {
  const source = readFileSync(join(SRC, "controlPlane/privacy.js"), "utf8");
  assert.match(source, /op: "resolveHandles"/);
  assert.match(source, /op: "opening"/);
});
