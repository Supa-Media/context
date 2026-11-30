// `/tex-eval/*` reaches Tex's eval service untouched over its binding; the search Test Set's own paths do not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { isTexEvalPath, passToTexEval } from "../src/http/texEvalPass.js";
import { isSearchTestSetPath } from "../src/search/testSet/door.js";

test("a Tex Test Set path is passed to the service as it came, with CORS added", async () => {
  const seen = [];
  const env = {
    TEX_EVAL_HTTP: {
      async fetch(request) {
        seen.push({ url: request.url, auth: request.headers.get("authorization") });
        return Response.json({ ok: true }, { status: 201 });
      },
    },
  };
  const request = new Request("https://mcp.example/tex-eval/v1/runs", { method: "POST", headers: { authorization: "Bearer t" } });
  assert.ok(isTexEvalPath(new URL(request.url).pathname));
  const answer = await passToTexEval(request, env);
  assert.equal(answer.status, 201);
  assert.equal(answer.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(seen, [{ url: "https://mcp.example/tex-eval/v1/runs", auth: "Bearer t" }]);
});

test("without the binding the path is not found", async () => {
  const answer = await passToTexEval(new Request("https://mcp.example/tex-eval/v1/runs"), {});
  assert.equal(answer.status, 404);
});

test("the search Test Set's paths are the gateway's own, and nothing else under /tex-eval/ is", () => {
  assert.ok(isSearchTestSetPath("/tex-eval/search/counts"));
  assert.ok(!isSearchTestSetPath("/tex-eval/v1/runs"));
  assert.ok(!isTexEvalPath("/tex-evalx/v1/runs"));
});
