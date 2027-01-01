/**
 * A failed call is a short code to its caller and one log line with the route and status, never the error's words
 * (Dev2, 2026-11-20: a computer job's save told the group "control plane unavailable" with no code, and nothing
 * logged which call failed).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ControlPlaneError, createTransport } from "../src/controlPlane/client.js";
import { failureCode, failureText, logCallFailure } from "../src/mcp/publicError.js";

const ENV = { CONTROL_PLANE_URL: "https://control-plane.test", GATEWAY_SECRET: "x".repeat(32) };

function capture(run) {
  const lines = [];
  const was = { error: console.error, log: console.log };
  console.error = (line) => lines.push(String(line));
  console.log = (line) => lines.push(String(line));
  return Promise.resolve()
    .then(run)
    .finally(() => Object.assign(console, was))
    .then((value) => ({ value, lines: lines.map((line) => { try { return JSON.parse(line); } catch { return { raw: line }; } }) }));
}

test("a status from the control plane is logged with its route and becomes a short code", async () => {
  const fetchImpl = async () => new Response("secret body /notes/private.md", { status: 503 });
  const { post } = createTransport(ENV, fetchImpl);
  const { value: error, lines } = await capture(() => post("/gateway/grants/create", { accessToken: "tok" }).catch((e) => e));
  assert.ok(error instanceof ControlPlaneError);
  assert.equal(error.route, "/gateway/grants/create");
  assert.equal(error.code, "CP-GRANTS-CREATE-503");
  const failed = lines.filter((line) => line.event === "control_plane_failed");
  assert.equal(failed.length, 1);
  assert.equal(failed[0].route, "/gateway/grants/create");
  assert.equal(failed[0].status, 503);
  assert.equal(failed[0].code, "CP-GRANTS-CREATE-503");
  assert.ok(!JSON.stringify(lines).includes("tok") && !JSON.stringify(lines).includes("private.md"));
});

test("a timeout and a transport failure each carry their route", async () => {
  const { post } = createTransport(ENV, async () => { throw new TypeError("boom https://x/?token=abc"); });
  const { value: error, lines } = await capture(() => post("/gateway/binding", {}).catch((e) => e));
  assert.equal(error.code, "CP-BINDING-REQUEST-FAILED");
  assert.ok(!JSON.stringify(lines).includes("abc"));
});

test("a caller reads the code and a plain sentence, never the internal words", async () => {
  const error = new ControlPlaneError("not served", null, "/gateway/tree/facts");
  const { value: code, lines } = await capture(() => logCallFailure(error, { method: "tools/call", tool: "write" }));
  assert.equal(code, "CP-TREE-FACTS-NOT-SERVED");
  const text = failureText(code);
  assert.match(text, /error CP-TREE-FACTS-NOT-SERVED/);
  assert.doesNotMatch(text, /control plane/i);
  const line = lines.find((entry) => entry.event === "mcp_call_failed");
  assert.equal(line.tool, "write");
  assert.equal(line.route, "/gateway/tree/facts");
  assert.equal(failureCode(new TypeError("x")), "INTERNAL-TYPEERROR");
  assert.equal(failureCode(new Error("x")), "INTERNAL");
});
