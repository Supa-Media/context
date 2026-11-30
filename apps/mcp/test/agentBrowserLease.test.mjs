/**
 * CONTEXT'S FILL RIDES ON THE QUESTION'S OWN BROWSER LEASE (Dev2, 2026-11-16;
 * `src/vault/agent/browserTyper.js`).
 *
 * One question drives a chat's browser at a time. Each question names itself
 * with a holder; the screenshot Worker answers 409 busy to anyone else. The
 * secret Context types into that browser carries the question's holder on its
 * own request, and a refusal for a busy browser is told as that, never as a
 * wrong password.
 *
 * ## Sabotage record
 *
 *   `bodyFor` dropping `holder` -> "a fill carries its question's holder" fails
 *   the typer treating a 409 busy like any failed fill
 *     -> "a fill on a busy browser says the browser is in use" fails
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { browserTyper, checkHandle } from "../src/vault/agent/browserTyper.js";

const OWNER = "a".repeat(64);
const ORIGIN = "https://shop.example.com";
const PAGE = { url: `${ORIGIN}/`, title: "Shop", text: "Welcome", elements: [] };

/** The screenshot Worker, busy for the first `busyFor` /browse calls. */
function binding({ busyFor = 0 } = {}) {
  const requests = [];
  let busy = busyFor;
  return {
    requests,
    fetch: async (url, init) => {
      const body = JSON.parse(init.body);
      const path = new URL(url).pathname;
      requests.push({ path, ...body });
      if (path === "/browse" && busy > 0) {
        busy -= 1;
        return Response.json({ busy: true, error: "another question is using this browser", retryMs: 60_000 }, { status: 409 });
      }
      return Response.json({ session: "bb-1", ran: body.steps.map((s) => ({ do: s.do, ok: true })), page: PAGE });
    },
  };
}

/** The handle one question sends for its Browserbase browser. */
const handleFor = (holder) => checkHandle({ provider: "browserbase", origin: ORIGIN, owner: OWNER, holder }).handle;
const fill = (typer) => typer.fillSecret({ ref: 1, value: "not-a-real-secret", origin: ORIGIN, field: "password" });

test("a fill carries its question's holder and the chat's browser tag, and another question its own", async () => {
  const SITE_SHOTS = binding();
  await fill(browserTyper(SITE_SHOTS, handleFor("h-0000000001")));
  await fill(browserTyper(SITE_SHOTS, handleFor("h-0000000001")));
  await fill(browserTyper(SITE_SHOTS, handleFor("h-0000000002")));
  const sent = SITE_SHOTS.requests.filter((r) => r.path === "/browse");
  assert.equal(sent.length, 3);
  assert.ok(sent.every((r) => r.provider === "browserbase" && r.owner === OWNER));
  assert.equal(sent[0].holder, "h-0000000001");
  assert.equal(sent[0].holder, sent[1].holder, "the fill rides on the question's own lease");
  assert.notEqual(sent[0].holder, sent[2].holder);
});

test("a fill on a busy browser says the browser is in use, never that the password failed", async () => {
  const SITE_SHOTS = binding({ busyFor: 1 });
  const filled = await fill(browserTyper(SITE_SHOTS, handleFor("h-0000000001")));
  assert.deepEqual(filled, { ok: false, reason: "browser busy" });
});

test("Cloudflare's own browser, with no owner, is sent no holder", async () => {
  const SITE_SHOTS = binding();
  const handle = checkHandle({ provider: "cloudflare", origin: ORIGIN, session: "sess-1" }).handle;
  assert.deepEqual(await fill(browserTyper(SITE_SHOTS, handle)), { ok: true });
  assert.equal(SITE_SHOTS.requests[0].holder, undefined);
  assert.equal(SITE_SHOTS.requests[0].session, "sess-1");
});
