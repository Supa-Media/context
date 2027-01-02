// What a hang-up does to a turn, on the Workers runtime itself: a cancelled request runs no `finally`, so the turns two
// of them held have to come free by themselves, and one still being worked on must not (`src/http/turns.js`).
//
// Sabotage, confirmed: with `forgetDead` made to do nothing the first case fails (the turns are never free again), and
// with the renewal removed the second does.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const MCP = join(dirname(fileURLToPath(import.meta.url)), "..");
const fromWrangler = createRequire(createRequire(join(MCP, "package.json")).resolve("wrangler/package.json"));
const { Miniflare, convertV4MiniflareOptions } = fromWrangler("miniflare");

const HEAVY = `
import { leasedTurns } from "./turns.js";
const turns = leasedTurns({ limit: 2, waitMs: 300, leaseMs: 1000 });
export default {
  async fetch(request) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/counts") return Response.json(turns.counts());
    const ms = Number(searchParams.get("ms"));
    const done = await turns.run(async () => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return "done";
    });
    return new Response(done ?? "busy");
  },
};
`;
/** The caller: gives up on the heavy Worker after \`hangUp\` milliseconds, as a person closing a page does. */
const CALLER = `
export default {
  async fetch(request, env) {
    const { pathname, search, searchParams } = new URL(request.url);
    const hangUp = Number(searchParams.get("hangUp"));
    try {
      const answer = await env.HEAVY.fetch("https://heavy" + pathname + search, hangUp ? { signal: AbortSignal.timeout(hangUp) } : {});
      return new Response(await answer.text());
    } catch {
      return new Response("hung up");
    }
  },
};
`;

let mf;
before(async () => {
  const module = (path, contents) => ({ type: "ESModule", path, contents });
  const compatibilityDate = "2026-08-01";
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        { name: "caller", modules: [module("caller.js", CALLER)], compatibilityDate, serviceBindings: { HEAVY: "heavy" } },
        { name: "heavy", modules: [module("heavy.js", HEAVY), module("turns.js", readFileSync(join(MCP, "src/http/turns.js"), "utf8"))], compatibilityDate },
      ],
    }),
  );
  await mf.ready;
});
after(() => mf?.dispose());

const ask = async (path) => await (await mf.dispatchFetch(`https://caller${path}`)).text();
const counts = async () => JSON.parse(await ask("/counts"));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("two callers that hang up close the gate for one lease, not for good", async () => {
  assert.deepEqual(await Promise.all([ask("/?ms=400&hangUp=100"), ask("/?ms=400&hangUp=100")]), ["hung up", "hung up"]);
  await sleep(500);
  // Their work would be over by now: this is the runtime never running their `finally`.
  assert.deepEqual(await counts(), { running: 2, waiting: 0 });
  await sleep(900);
  assert.deepEqual(await counts(), { running: 0, waiting: 0 });
  assert.equal(await ask("/?ms=1"), "done");
});

test("work longer than the lease keeps its turn", async () => {
  const long = [ask("/?ms=2500"), ask("/?ms=2500")];
  await sleep(1700);
  assert.deepEqual(await counts(), { running: 2, waiting: 0 });
  assert.equal(await ask("/?ms=1"), "busy");
  assert.deepEqual(await Promise.all(long), ["done", "done"]);
  assert.deepEqual(await counts(), { running: 0, waiting: 0 });
});
