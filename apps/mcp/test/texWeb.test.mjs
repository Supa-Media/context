/**
 * `tex_web` (`src/tools/texWeb.js`): the web search a texted turn in Tex's own Worker asks Context for, made with
 * Context's key over the door. These are the attacks: a grant that is not a texting one is refused and reaches no
 * provider; the key goes in a header, never in the address, and is never in the answer; a query past the bounds is
 * refused before any call; an answer carries the provider's words only (markup stripped), and pictures only `https://`
 * addresses; a model's call (`callToolForSession`) does not know the name; and a gateway with no key, in-process,
 * offers no search.
 *
 * ## Sabotage record
 *
 * Run as temporary local edits and reverted (2026-11-29):
 *
 * 1. `texWebAction` without its `TURN_CLIENTS` check: "a console or other grant is refused" fails.
 * 2. The key put in the address (`url.searchParams.set("key", …)`): "the key travels in a header only" fails.
 * 3. The check-in's grant left out of `texWebAction`'s clients: "a check-in's grant may search the web" fails; its ops
 *    not narrowed to search: the same check fails on pictures.
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { SEARCH_UNAVAILABLE, texWebAction } from "../src/tools/texWeb.js";
import { callTexAction, callToolForSession } from "../src/tools/session.js";
import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../src/machines/reach.js";
import { HEARTBEAT_CLIENT_ID } from "../../../packages/shared/src/texContract/texClients.cjs";

const KEY = "brave-example-not-a-real-key";
const door = { env: { BRAVE_SEARCH_API_KEY: KEY } };
const texting = { actorClientId: TEXTS_CLIENT_ID };

function fakeBrave(body = {}, status = 200) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), headers: init?.headers ?? {} });
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  };
  return { calls, fetchImpl };
}

const WEB = {
  web: {
    results: [
      { title: "<strong>Pizza</strong> &amp; more", url: "https://example.com/pizza", description: "Best <strong>pizza</strong>" },
      { title: "No address", description: "dropped" },
    ],
  },
};
const PICTURES = {
  results: [
    { title: "A pie", url: "https://example.com/p", properties: { url: "https://img.example.com/a.jpg" }, thumbnail: { src: "https://t.example.com/a.jpg" } },
    { title: "Plain http", url: "http://example.com/q", properties: { url: "http://img.example.com/b.jpg" } },
  ],
};

test("a texting grant's search is answered as data, with the provider's words only", async () => {
  const brave = fakeBrave(WEB);
  const result = await texWebAction({ op: "search", query: "  pizza \n near me " }, texting, door, { fetchImpl: brave.fetchImpl });
  assert.equal(result.isError, undefined);
  assert.deepEqual(result.structuredContent.results, [{ title: "Pizza & more", url: "https://example.com/pizza", description: "Best pizza" }]);
  assert.equal(new URL(brave.calls[0].url).searchParams.get("q"), "pizza near me");
});

test("the key travels in a header only, and never in the answer", async () => {
  const brave = fakeBrave(WEB);
  const result = await texWebAction({ op: "search", query: "pizza" }, texting, door, { fetchImpl: brave.fetchImpl });
  assert.equal(brave.calls[0].headers["x-subscription-token"], KEY);
  assert.ok(!brave.calls[0].url.includes(KEY));
  assert.ok(!JSON.stringify(result).includes(KEY));
});

test("pictures carry only https addresses", async () => {
  const brave = fakeBrave(PICTURES);
  const result = await texWebAction({ op: "pictures", query: "pie" }, { actorClientId: TEXTS_GROUP_CLIENT_ID }, door, { fetchImpl: brave.fetchImpl });
  assert.deepEqual(result.structuredContent.results, [{ title: "A pie", page: "https://example.com/p", src: "https://img.example.com/a.jpg", copy: "https://t.example.com/a.jpg" }]);
  assert.ok(brave.calls[0].url.includes("/images/search"));
});

test("a console or other grant is refused, and reaches no provider", async () => {
  for (const session of [{ actorClientId: "context_console" }, { actorClientId: "some_client" }, {}, null]) {
    const brave = fakeBrave(WEB);
    const result = await texWebAction({ op: "search", query: "pizza" }, session, door, { fetchImpl: brave.fetchImpl });
    assert.equal(result.isError, true);
    assert.equal(brave.calls.length, 0);
  }
});

test("a check-in's grant may search the web, and nothing else of it: no pictures, no browser tag", async () => {
  // A look's web is search only (`heartbeat.js` `checkInWeb`; Dev2, 2026-11-20). In Tex's Worker it asks Context for
  // it on the check-in's own grant, so refusing that grant took search away from every look on the Worker.
  const checkIn = { actorClientId: HEARTBEAT_CLIENT_ID };
  const brave = fakeBrave(WEB);
  const searched = await texWebAction({ op: "search", query: "dentist" }, checkIn, door, { fetchImpl: brave.fetchImpl });
  assert.equal(searched.isError, undefined);
  assert.deepEqual(searched.structuredContent.results, [{ title: "Pizza & more", url: "https://example.com/pizza", description: "Best pizza" }]);
  for (const args of [{ op: "pictures", query: "pie" }, { op: "browser_tag" }]) {
    const none = fakeBrave(PICTURES);
    const refused = await texWebAction(args, checkIn, door, { fetchImpl: none.fetchImpl });
    assert.equal(refused.isError, true, args.op);
    assert.equal(none.calls.length, 0, args.op);
  }
});

test("a bad op, an empty or overlong query, or no key is refused before any call", async () => {
  for (const args of [{ op: "open", query: "x" }, { op: "search", query: "   " }, { op: "search", query: "x".repeat(301) }, { op: "search" }, null]) {
    const brave = fakeBrave(WEB);
    assert.equal((await texWebAction(args, texting, door, { fetchImpl: brave.fetchImpl })).isError, true);
    assert.equal(brave.calls.length, 0);
  }
  const brave = fakeBrave(WEB);
  assert.equal((await texWebAction({ op: "search", query: "x" }, texting, { env: {} }, { fetchImpl: brave.fetchImpl })).isError, true);
  assert.equal((await texWebAction({ op: "search", query: "x" }, texting, {}, { fetchImpl: brave.fetchImpl })).isError, true);
  assert.equal(brave.calls.length, 0);
});

test("a refused or unreachable provider is a tool error, never a throw", async () => {
  assert.equal((await texWebAction({ op: "search", query: "x" }, texting, door, { fetchImpl: fakeBrave({}, 429).fetchImpl })).isError, true);
  const down = async () => {
    throw new Error("offline");
  };
  assert.equal((await texWebAction({ op: "search", query: "x" }, texting, door, { fetchImpl: down })).isError, true);
});

test("a spent search plan (402) is the clean search-unavailable answer, for search and pictures", async () => {
  for (const op of ["search", "pictures"]) {
    const spent = await texWebAction({ op, query: "x" }, texting, door, { fetchImpl: fakeBrave({ error: "quota" }, 402).fetchImpl });
    assert.equal(spent.isError, true, op);
    assert.equal(spent.content[0].text, SEARCH_UNAVAILABLE, op);
    assert.doesNotMatch(spent.content[0].text, /402|quota/, op);
  }
  // Any other refusal keeps its status, so a broken key is still told apart from a spent plan.
  const refused = await texWebAction({ op: "search", query: "x" }, texting, door, { fetchImpl: fakeBrave({}, 401).fetchImpl });
  assert.notEqual(refused.content[0].text, SEARCH_UNAVAILABLE);
});

test("the door answers it, and a model's call does not know the name", async () => {
  const viaDoor = await callTexAction({ name: "tex_web", arguments: { op: "search", query: "x" } }, null, { actorClientId: "context_console" }, door);
  assert.equal(viaDoor.isError, true);
  assert.match(viaDoor.content[0].text, /texting grant/);
  const viaModel = await callToolForSession({ name: "tex_web", arguments: { op: "search", query: "x" } }, { env: {} }, { actorClientId: TEXTS_CLIENT_ID, scopes: ["context:read"] }).catch((error) => ({ isError: true, thrown: error }));
  assert.equal(viaModel.isError, true);
});
