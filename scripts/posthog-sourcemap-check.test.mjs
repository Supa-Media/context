import assert from "node:assert/strict";
import test from "node:test";
import {
  SYNTHETIC_FILE,
  SYNTHETIC_SOURCE,
  SYNTHETIC_THROW_LINE,
  apiHost,
  bundleFrame,
  chunkIdOf,
  exceptionEvent,
  refusalLines,
  resolvedVerdict,
} from "./posthog-sourcemap-check.mjs";

test("the throw line constant points at the throw in the made-up source", () => {
  assert.match(SYNTHETIC_SOURCE.split("\n")[SYNTHETIC_THROW_LINE - 1], /throw new Error/);
});

test("the API host is the app host for PostHog's ingest hosts", () => {
  assert.equal(apiHost("https://us.i.posthog.com"), "https://us.posthog.com");
  assert.equal(apiHost("https://eu.i.posthog.com/"), "https://eu.posthog.com");
  assert.equal(apiHost("https://posthog.example.test/"), "https://posthog.example.test");
});

test("the chunk id is read from the trailing comment inject writes", () => {
  const bundle = "code();\n//# sourceMappingURL=x.mjs.map\n\n//# chunkId=80c9db57-c7e0-55f4-b222-e676f9d7425e\n";
  assert.equal(chunkIdOf(bundle), "80c9db57-c7e0-55f4-b222-e676f9d7425e");
  assert.equal(chunkIdOf("code();"), null);
});

test("the first frame in the bundle is found, not the caller's", () => {
  const stack = [
    "Error: Synthetic source map check",
    "    at r (file:///tmp/w/dist/x.mjs:1:362)",
    "    at Module.t (file:///tmp/w/dist/x.mjs:1:433)",
    "    at file:///tmp/run.mjs:13:58",
  ].join("\n");
  assert.deepEqual(bundleFrame(stack, "x.mjs"), { function: "r", lineno: 1, colno: 362 });
  assert.equal(bundleFrame(stack, "y.mjs"), null);
});

test("the event carries the chunk id on its frame and no person profile", () => {
  const event = exceptionEvent({ token: "phc_fake", checkId: "check-1", frame: { function: "r", lineno: 1, colno: 9 }, chunkId: "c1", filename: "https://sourcemap-check.invalid/x.mjs" });
  assert.equal(event.event, "$exception");
  assert.equal(event.properties.$exception_list[0].stacktrace.frames[0].chunk_id, "c1");
  assert.equal(event.properties.$process_person_profile, false);
});

test("a frame passes only when resolved to the made-up file and line", () => {
  const frames = (frame) => [{ stacktrace: { frames: [frame] } }];
  assert.equal(resolvedVerdict(frames({ resolved: true, source: `../${SYNTHETIC_FILE}`, line: SYNTHETIC_THROW_LINE })).ok, true);
  assert.equal(resolvedVerdict(JSON.stringify(frames({ resolved: true, source: SYNTHETIC_FILE, line: SYNTHETIC_THROW_LINE }))).ok, true);
  assert.equal(resolvedVerdict(frames({ resolved: false, resolve_failure: "no symbol set" })).ok, false);
  assert.equal(resolvedVerdict(frames({ resolved: true, source: "other.js", line: SYNTHETIC_THROW_LINE })).ok, false);
  assert.equal(resolvedVerdict(frames({ resolved: true, source: SYNTHETIC_FILE, line: 3 })).ok, false);
  assert.equal(resolvedVerdict([]).ok, false);
});

test("a refusal is printed without the request URL or colour codes", () => {
  const stderr = "\u001b[33m WARN\u001b[0m Operation failed: Some(API error: status='403' url='https://us.posthog.com/api/projects/12345/error_tracking/symbol_sets/bulk_start_upload' error='permission_denied' details='API key missing required scope'.)\n    1: API error: status='403' url='https://us.posthog.com/api/projects/12345/x' error='permission_denied'\n";
  const said = refusalLines(stderr);
  assert.match(said, /status='403'/);
  assert.doesNotMatch(said, /12345|https:|\u001b/);
});

test("tokenMatchesProject compares the project's public token without printing it", async () => {
  const { tokenMatchesProject } = await import("./posthog-sourcemap-check.mjs");
  const real = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ api_token: "phc_a" }) });
    assert.equal(await tokenMatchesProject("https://x", "1", "k", "phc_a"), true);
    assert.equal(await tokenMatchesProject("https://x", "1", "k", "phc_b"), false);
    globalThis.fetch = async () => ({ ok: false });
    assert.equal(await tokenMatchesProject("https://x", "1", "k", "phc_a"), null);
  } finally {
    globalThis.fetch = real;
  }
});
