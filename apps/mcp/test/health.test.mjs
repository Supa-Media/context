// `GET /health` names the deployed commit, the tex-contract version and the versions it took back, and nothing else
// (docs/deploy-order.md).
// Sabotage: drop the SHA check in `handleHealth` and "a value that is not a commit reads as null" fails.
import { test } from "node:test";
import assert from "node:assert/strict";
import { route } from "../src/http/route.js";
import { handleHealth } from "../src/http/health.js";

const SHA = "0123456789abcdef0123456789abcdef01234567";

test("the gateway's /health names its commit and contract, uncached", async () => {
  const answer = await route(new Request("https://gateway.test/health"), { TEX_CODE_VERSION: SHA, TEX_CONTRACT_VERSION: "0.4.0" }, { waitUntil() {} });
  assert.equal(answer.status, 200);
  assert.equal(answer.headers.get("cache-control"), "no-store");
  assert.deepEqual(await answer.json(), { ok: true, service: "gateway", commit: SHA, contract: "0.4.0", takenBack: [] });
});

test("a value that is not a commit or a version reads as null", async () => {
  const answer = handleHealth(new Request("https://gateway.test/health"), { TEX_CODE_VERSION: "secret-ish value", TEX_CONTRACT_VERSION: "latest" });
  assert.deepEqual(await answer.json(), { ok: true, service: "gateway", commit: null, contract: null, takenBack: [] });
  const unset = handleHealth(new Request("https://gateway.test/health"), {});
  assert.deepEqual(await unset.json(), { ok: true, service: "gateway", commit: null, contract: null, takenBack: [] });
});

test("a commit that took versions back names them, and only versions", async () => {
  const answer = handleHealth(new Request("https://gateway.test/health"), { TEX_CONTRACT_VERSION: "0.16.236", TEX_CONTRACT_TAKEN_BACK: "0.16.234,0.16.235,secret-ish value," });
  assert.deepEqual((await answer.json()).takenBack, ["0.16.234", "0.16.235"]);
});

test("only GET and HEAD", async () => {
  const answer = handleHealth(new Request("https://gateway.test/health", { method: "POST" }), {});
  assert.equal(answer.status, 405);
});
