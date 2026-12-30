// Run the repository's real workspace suite verbatim. Only the namespace's
// fetch target changes. The JS client, control-plane door, and all assertions
// are still the ones used against the Durable Object.
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { run } from "node:test";
import { fileURLToPath } from "node:url";
import { cleanup, report } from "./rust-store.mjs";

const suite = new URL("../../apps/mcp/test/workspaceStore.test.mjs", import.meta.url);
const adapter = new URL("./rust-store.mjs", import.meta.url);
let redirected = false;
const hook = registerHooks({
  resolve(specifier, context, next) {
    if (context.parentURL === suite.href && specifier === "../src/workspaceStore/serve.js") {
      redirected = true;
      return { url: adapter.href, shortCircuit: true };
    }
    return next(specifier, context);
  },
});

let passed = 0;
let failed = 0;
try {
  // Same isolate so the hook, counters and per-object directories stay local.
  for await (const { type, data } of run({ files: [fileURLToPath(suite)], isolation: "none" })) {
    if (type === "test:fail" || (type === "test:pass" && (data.skip || data.todo))) {
      failed++;
      console.error(data.name, data.details.error ?? data.skip ?? data.todo);
    } else if (type === "test:pass") {
      passed++;
      console.log("ok", data.name);
    }
  }
  assert.equal(failed, 0, "Workspace contract failures, skips or TODOs");
  assert.ok(passed >= 25, "Expected the full workspaceStore.test.mjs suite");
  assert.ok(redirected, "Workspace store import did not match");
  report(passed);
} finally {
  hook.deregister();
  cleanup();
}
