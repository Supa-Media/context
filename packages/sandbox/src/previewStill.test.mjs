/** A preview's own copy of the scripts-off HTML frame, and that no other host or path has one. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { PLACEHOLDERS } from "./build-artifact.mjs";
import { previewStillResponse } from "./previewStill.mjs";

const at = (host, path = "/v1/still") => previewStillResponse(new Request(`https://${host}${path}`));

test("framed only by that pull request's app, which is on another host", async () => {
  const response = await at("context-emulators-pr12.example.workers.dev");
  assert.equal(response.status, 200);
  const policy = response.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors https:\/\/pr12\.preview\.context\.lc https:\/\/context-router-pr12\.example\.workers\.dev;/);
  assert.match(policy, /default-src 'none'/);
  assert.doesNotMatch(policy, /unsafe-eval|allow-same-origin|script-src[^;]*unsafe-inline/);
});

test("nowhere else", () => {
  for (const host of [
    "context.lc",
    "pr12.preview.context.lc",
    "context-router-pr12.example.workers.dev",
    "context-emulators.example.workers.dev",
    "context-emulators-pr12.example.workers.dev.evil.test",
    "evil-context-emulators-pr12.example.workers.dev",
  ]) {
    assert.equal(at(host), null, host);
  }
  assert.equal(at("context-emulators-pr12.example.workers.dev", "/health"), null);
});

test("the preview's build names that Worker, by a placeholder the deploy fills in", () => {
  const build = readFileSync(new URL("../../../.github/workflows/preview-build.yml", import.meta.url), "utf8");
  const named = /EXPO_PUBLIC_HTML_BLOCK_ORIGIN="([^"]+)"/.exec(build)?.[1];
  assert.equal(PLACEHOLDERS[named], "EMULATORS_ORIGIN");
});
