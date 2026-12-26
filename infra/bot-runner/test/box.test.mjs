/**
 * The one door to a bot's box (`src/box.js`, SUPA-316): what it hands on, and that nothing else in this Worker reaches
 * the container by itself, so a computer of our own can later stand in for Cloudflare's.
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";

import { boxOf } from "../src/box.js";
import { imageOf } from "../src/container.js";

function world(extra = {}) {
  const calls = [];
  // Every method answers only as a method of the container, as the runtime's own do.
  const said = (name) => function (...args) {
    assert.equal(this, container, `${name} is called on the container`);
    calls.push([name, ...args]);
    return `${name} answered`;
  };
  const container = { running: false, images: { base: "image@sha256:aa" }, ...extra };
  for (const name of ["start", "exec", "destroy", "monitor", "setInactivityTimeout", "snapshotContainer", "getTcpPort", "interceptOutboundHttps", "interceptOutboundHttp"]) container[name] = said(name);
  const exports = { InjectSecrets: ({ props }) => ({ handler: "inject", props }), AllowHost: ({ props }) => ({ handler: "allow", props }) };
  return { calls, container, box: boxOf({ container, exports }) };
}

test("each action goes to the container with its own arguments, and its answer comes back", () => {
  const { box, calls } = world();
  const asks = [["start", { image: "a", instance: "b" }], ["exec", ["true"], { user: "1000:1000" }], ["destroy"], ["monitor"], ["setInactivityTimeout", 5], ["snapshotContainer", {}], ["getTcpPort", 8080]];
  for (const [name, ...args] of asks) assert.equal(box[name](...args), `${name} answered`);
  assert.deepEqual(calls, asks);
});

test("running and images are read each time, and an object with no container is not running", () => {
  const { box, container } = world();
  assert.equal(box.running, false);
  container.running = true;
  assert.equal(box.running, true);
  assert.equal(imageOf(box), "image@sha256:aa");
  assert.equal(boxOf({}).running, false);
  assert.equal(imageOf(boxOf({})), null);
});

test("a route goes to its own handler on its own protocol, and only a secret's route gets the adding one", () => {
  const { box, calls } = world();
  const secret = { host: "api.github.com", header: "Authorization", value: "token fake" };
  const open = { host: "example.test", protocol: "http" };
  box.route({ kind: "inject", protocol: "https", host: "api.github.com", props: secret });
  box.route({ kind: "allow", protocol: "http", host: "example.test", props: open });
  assert.deepEqual(calls, [
    ["interceptOutboundHttps", "api.github.com", { handler: "inject", props: secret }],
    ["interceptOutboundHttp", "example.test", { handler: "allow", props: open }],
  ]);
});

test("no other file reaches the container or its handlers", () => {
  const src = new URL("../src/", import.meta.url);
  const reaches = /\bctx\s*\??\.\s*(container|exports)\b|\{[^}]*\b(container|exports)\b[^}]*\}\s*=\s*(\w+\.)*ctx\b|\.\s*(interceptOutbound\w*|InjectSecrets|AllowHost)\b/;
  const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
  const files = readdirSync(src).filter((name) => /\.m?js$/.test(name));
  const found = files.filter((name) => reaches.test(code(readFileSync(new URL(name, src), "utf8"))));
  assert.deepEqual(found, ["box.js"]);
});
