// The Lab's test-chat object is gone from the gateway: no class is exported, the migration that deletes it is the
// last word on it, and the gateway's entry imports nothing from the Lab.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as gateway from "../src/index.js";

const toml = readFileSync(new URL("../wrangler.toml", import.meta.url), "utf8");

test("no LabSandbox class is exported, and a migration deletes it", () => {
  assert.equal(gateway.LabSandbox, undefined);
  assert.match(toml, /tag = "v17-lab-sandbox-retired"\ndeleted_classes = \["LabSandbox"\]/);
  assert.doesNotMatch(toml, /class_name = "LabSandbox"/, "no environment binds it");
});

test("the gateway's entry imports nothing from the Lab", () => {
  const source = readFileSync(new URL("../src/index.js", import.meta.url), "utf8");
  assert.doesNotMatch(source, /from\s+["'][^"']*packages\/lab\//);
});
