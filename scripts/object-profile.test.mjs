/** `object-profile.mjs`: the profiler's file read right, and that nothing but names and numbers can leave it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { gzipSync } from "node:zlib";
import { capture, CLASS, readProfile, report, secondsOf } from "./object-profile.mjs";

const OBJECT = "a1".repeat(32);
const varint = (value) => {
  const out = [];
  for (let left = value; ; left = Math.floor(left / 128)) {
    if (left < 128) return [...out, left];
    out.push((left % 128) | 0x80);
  }
};
const field = (number, value) => (typeof value === "number" ? [...varint(number * 8), ...varint(value)] : [...varint(number * 8 + 2), ...varint(value.length), ...value]);
const text = (value) => [...new TextEncoder().encode(value)];

/** `leaf <- caller`, 30 ms, and `caller` on its own, 10 ms. */
function profile(names = ["canSee", "engine.js", "serve", "/src/serve.js"], unit = "nanoseconds") {
  const strings = ["", "samples", "count", "cpu", unit, ...names];
  return new Uint8Array([
    ...field(1, [...field(1, 1), ...field(2, 2)]),
    ...field(1, [...field(1, 3), ...field(2, 4)]),
    ...field(2, [...field(1, [1, 2]), ...field(2, [...varint(3), ...varint(30_000_000)])]),
    ...field(2, [...field(1, 2), ...field(2, 1), ...field(2, 10_000_000)]),
    ...field(4, [...field(1, 1), ...field(4, field(1, 1))]),
    ...field(4, [...field(1, 2), ...field(4, field(1, 2))]),
    ...field(5, [...field(1, 1), ...field(2, 5), ...field(4, 6)]),
    ...field(5, [...field(1, 2), ...field(2, 7), ...field(4, 8)]),
    ...strings.flatMap((each) => field(6, text(each))),
  ]);
}

test("time is given to the function that spent it, and to what called it", () => {
  const read = readProfile(profile());
  assert.equal(read.total, 40);
  assert.deepEqual(read.functions, [
    { name: "canSee", file: "engine.js", self: 30, total: 30 },
    { name: "serve", file: "serve.js", self: 10, total: 40 },
  ]);
  assert.match(report(read, 30), /^\| serve \| serve\.js \| 10 \| 40 \|$/m);
});

test("a name that is no function's is not printed, and a file that is no profile is refused", () => {
  const out = report(readProfile(profile(["notes/A secret plan.md", "a b", "(garbage collector)", ""])), 30);
  assert.doesNotMatch(out, /secret|a b/);
  assert.match(out, /^\| other \| other \| 30 \| 30 \|$/m);
  assert.match(out, /^\| \(garbage collector\) \|  \| 10 \| 40 \|$/m);
  assert.throws(() => readProfile(profile().subarray(0, 60)));
  assert.throws(() => readProfile(profile(undefined, "count")), /no time/);
});

test("it profiles the busiest object, and says neither its id nor what Cloudflare answered when it is refused", async () => {
  const asked = [];
  const from = (refuse) => async (url, init) => {
    asked.push([url, init]);
    if (url.includes(refuse)) return new Response(OBJECT, { status: 403 });
    if (url.endsWith("/sql")) return Response.json({ data: [{ object: OBJECT }] });
    if (url.includes("/namespaces")) return Response.json({ success: true, result: ["context-workspace-store-pr1", "context-mcp", "context-workspace-store"].map((script, at) => ({ script, class: CLASS, id: `ns${at}` })) });
    return new Response(gzipSync(profile()));
  };
  const options = { accountId: "acc", token: "t", seconds: 30 };
  assert.equal(readProfile(await capture({ ...options, fetchImpl: from("nothing") })).total, 40);
  assert.deepEqual(JSON.parse(asked.at(-1)[1].body), { duration_ms: 30_000, profile_type: "cpu", namespace_id: "ns2", actor_id: OBJECT });
  assert.match(asked.at(-1)[0], /\/workers\/workers\/context-workspace-store\/versions\/latest-deployed\/profile$/);
  for (const refuse of ["/sql", "/namespaces", "/profile"]) {
    await assert.rejects(capture({ ...options, fetchImpl: from(refuse) }), (error) => /(refused \(|answered )403/.test(error.message) && !error.message.includes(OBJECT));
  }
});

test("it samples for a second to fifty", () => {
  assert.equal(secondsOf("50"), 50);
  for (const bad of ["0", "51", "2.5", "x"]) assert.throws(() => secondsOf(bad));
});
