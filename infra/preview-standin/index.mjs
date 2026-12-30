/**
 * Preview-only GitHub stand-in for SUPA-432 route 2 (brief section 4).
 *
 * A private Worker reached only through the runner's preview-only `GITHUB_STANDIN` service binding. It holds no
 * token, is not reachable from the internet (`workers_dev: false`, no routes), returns fixed JSON with a call
 * counter so two real reads have different bodies, and sends the `x-ratelimit-remaining` / `x-ratelimit-reset`
 * headers the reserve reads. It logs only the method and path, never a header or body.
 *
 * Control endpoints, usable only through the preview's own bindings:
 *   GET  /__standin/stats  -> { calls, requests }
 *   POST /__standin/reset  -> { calls: 0 }
 */

let calls = 0;
const requests = [];

const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), {
  status,
  headers: { "content-type": "application/json", ...headers },
});

export default {
  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === "/__standin/stats" && request.method === "GET") {
      return json({ calls, requests });
    }
    if (url.pathname === "/__standin/reset" && request.method === "POST") {
      calls = 0;
      requests.length = 0;
      return json({ calls: 0 });
    }

    calls += 1;
    const entry = `call-${calls}`;
    const remaining = Number(request.headers.get("x-standin-remaining"));
    const reset = Number(request.headers.get("x-standin-reset"));
    requests.push({ call: calls, method: request.method, path: url.pathname });
    if (requests.length > 200) requests.shift();
    console.log(JSON.stringify({ event: "preview_standin_call", call: calls, method: request.method, path: url.pathname }));

    const headers = {
      "x-ratelimit-remaining": String(Number.isFinite(remaining) && remaining >= 0 ? Math.floor(remaining) : 5000),
      "x-ratelimit-reset": String(Number.isFinite(reset) && reset > 0 ? Math.floor(reset) : Math.floor(Date.now() / 1000) + 3600),
    };
    // A write is acknowledged; every read is fixed JSON that carries this call's number, so a real second call
    // returns a different body while a cache hit returns the first call's body unchanged.
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ ok: true, standin: true, call: calls, entry, path: url.pathname }, 200, headers);
    }
    return json({
      standin: true,
      call: calls,
      entry,
      path: url.pathname,
      method: request.method,
      body: null,
      url: url.href,
    }, 200, headers);
  },
};
