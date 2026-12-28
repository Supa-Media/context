/**
 * Which OpenRouter models a bot may run on and who may serve them (`src/botRunner/openRouterCatalog.js`): a private US
 * offer wherever a model has one, and never a run on a model without a price. Fake companies throughout.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { catalogOf, catalogReader, readOffer, MAX_HOSTS } from "../src/botRunner/openRouterCatalog.js";
import { askOfBody, runAct } from "../src/botRunner/appRoute.js";
import { SCOPE_READ } from "../src/session.js";

const model = (id, more = {}) => ({ id, name: `Maker: ${id.split("/")[1]}`, created: 1, context_length: 200000, supported_parameters: ["tools"], architecture: { output_modalities: ["text"] }, endpoints: ["/api/v1/messages"], pricing: { prompt: "0.000001", completion: "0.000002" }, ...more });
const offer = (tag, more = {}) => ({ model_id: "maker/one", provider_name: "Acme", tag, context_length: 200000, supported_parameters: ["tools"], service_tier: null, safety_retention: false, quantization: "fp8", pricing: { prompt: "0.000001", completion: "0.000002", input_cache_read: "0.0000001" }, ...more });
const providers = [{ name: "Acme", headquarters: "US", datacenters: null }, { name: "Beta", headquarters: "US", datacenters: ["US"] }, { name: "Mixed", headquarters: "US", datacenters: ["US", "SG"] }, { name: "Abroad", headquarters: "CN", datacenters: ["US"] }, { name: "Unsaid", headquarters: null, datacenters: null }];
const one = (privateOffers, more) => catalogOf({ models: [model("maker/one", more)], providers, privateOffers })[0];

// A US company that names no place counts: most name none, and the notes say so.
test("only a US company's own offer that keeps nothing is private", () => {
  assert.deepEqual(one([offer("acme")]).hosts, ["acme"]);
  for (const bad of [
    offer("abroad", { provider_name: "Abroad" }), offer("mixed", { provider_name: "Mixed" }), offer("unsaid", { provider_name: "Unsaid" }),
    offer("acme/global"), offer("acme/fp8/eu-west-1"), offer("acme", { safety_retention: true }), offer("acme", { safety_retention: undefined }),
    offer("acme/flex"), offer("acme", { service_tier: "priority" }), offer("acme", { supported_parameters: [] }), offer("acme", { context_length: 40000 }), offer("acme", { pricing: {} }),
  ]) {
    const got = one([bad]);
    assert.deepEqual([got.private, got.hosts], [false, []], JSON.stringify(bad));
  }
});

test("a tag that would also reach an unsafe offer is left out", () => {
  assert.equal(one([offer("acme"), offer("acme/global")]).private, false);
  assert.equal(one([offer("acme"), offer("acme/zdr", { safety_retention: true })]).private, false);
  assert.deepEqual(one([offer("acme/us"), offer("acme/global")]).hosts, ["acme/us"]);
});

test("the cheapest for cached text goes first, a compressed one last, and the run is priced at the dearest", () => {
  const got = one([
    offer("acme/fp4", { quantization: "fp4", pricing: { prompt: "0.0000001", completion: "0.0000001", input_cache_read: "0" } }),
    offer("beta/fp8", { provider_name: "Beta", pricing: { prompt: "0.0000005", completion: "0.000001" } }),
    offer("acme/fp8", { pricing: { prompt: "0.000002", completion: "0.000004", input_cache_read: "0.00000001", overrides: [{ prompt: "0.000003", completion: "0.000006" }] } }),
  ]);
  assert.deepEqual(got.hosts, ["acme/fp8", "beta/fp8", "acme/fp4"]);
  assert.deepEqual(Object.fromEntries(Object.entries(got.price).map(([k, v]) => [k, Math.round(v * 1000) / 1000])), { inPerM: 3, outPerM: 6, cachePerM: 0.5, cacheWritePerM: 3 });
  assert.equal(one(["a", "b", "c", "d"].map((each) => offer(`acme/${each}`))).hosts.length, MAX_HOSTS);
});

test("a model a bot can't work on isn't listed", () => {
  const models = [model("maker/ok"), model("maker/free:free"), model("~maker/latest"), model("openrouter/auto"), model("maker/no-tools", { supported_parameters: [] }), model("maker/pictures", { architecture: { output_modalities: ["text", "image"] } }), model("maker/short", { context_length: 32000 }), model("maker/chat", { endpoints: ["/api/v1/chat/completions"] })];
  assert.deepEqual(catalogOf({ models, providers, privateOffers: [] }).map((each) => each.id), ["maker/ok"]);
});

const serving = (routes, asked = []) => async (url) => {
  const path = url.replace("https://openrouter.ai/api/v1", "");
  asked.push(path);
  return path in routes ? Response.json({ data: routes[path] }) : new Response("{}", { status: routes.status ?? 404 });
};
const lists = { "/models": [model("maker/one"), model("maker/two")], "/providers": providers, "/endpoints/zdr": [offer("acme")] };

test("a model with no private offer runs on what there is, marked, and one nobody offers doesn't run", async () => {
  const two = { endpoints: [offer("abroad", { provider_name: "Abroad", safety_retention: undefined }), offer("abroad/flex")] };
  const fetcher = serving({ ...lists, "/models/maker/two/endpoints": two });
  const got = await readOffer("maker/two", fetcher, catalogReader());
  assert.deepEqual([got.private, got.hosts], [false, ["abroad"]]);
  assert.equal((await readOffer("maker/one", fetcher, catalogReader())).private, true);
  assert.equal(await readOffer("maker/three", fetcher, catalogReader()), null);
  assert.equal(await readOffer("maker/two", serving(lists), catalogReader()), null);
  await assert.rejects(readOffer("maker/two", serving({ ...lists, "/models/maker/two/endpoints": {} }), catalogReader()));
  await assert.rejects(readOffer("maker/two", serving({ ...lists, status: 503 }), catalogReader()));
});

test("an offer that says it costs nothing to read has no price a limit could count", () => {
  const free = { prompt: "0", completion: "0.000002" };
  assert.equal(one([offer("acme", { pricing: free })]).private, false);
});

test("the list is kept ten minutes, and an old one stands in for a read that fails", async () => {
  let at = 0;
  const asked = [];
  const read = catalogReader({ now: () => at });
  await assert.rejects(read(serving({ status: 500 })));
  assert.equal((await read(serving(lists, asked))).length, 2);
  await read(serving(lists, asked));
  assert.equal(asked.length, 3);
  at = 11 * 60_000;
  assert.equal((await read(serving({ status: 500 }))).length, 2);
  // A private list that changed shape never turns every model into one that isn't private.
  const changed = { ...lists, "/endpoints/zdr": [offer("acme", { safety_retention: undefined })] };
  assert.equal((await read(serving(changed)))[0].private, true);
  await assert.rejects(catalogReader()(serving(changed)));
  for (const path of ["/models", "/providers", "/endpoints/zdr"]) await assert.rejects(catalogReader()(serving({ ...lists, [path]: [] })), path);
  at = 25 * 60 * 60_000;
  await assert.rejects(read(serving({ status: 500 })), "a day-old list is too old");
});

test("the picker is given each model's name, price and whether it is private, and a logged refusal when the list can't be read", async (t) => {
  const env = { CONTEXT_BOT_RUNNER: "on", BOT_RUNNER: { fetch() {} } };
  const session = { scopes: [SCOPE_READ] };
  const ask = askOfBody({ op: "openrouter-models", bot: "ledger" });
  const act = (catalog, as = session) => runAct(ask, { actor: { workspaceId: "w1" } }, as, env, { catalog });
  const [body, status] = await act(async () => [{ id: "maker/one", name: "One", maker: "Maker", private: false, hosts: ["acme"], price: { inPerM: 1, outPerM: 2, cachePerM: 0.1 }, context: 200000 }]);
  assert.equal(status, 200);
  assert.deepEqual(body, { on: true, models: [{ id: "maker/one", name: "One", maker: "Maker", private: false, price: { inPerM: 1, outPerM: 2 } }] });
  const unpriced = catalogOf({ models: [model("maker/one"), model("maker/router", { pricing: { prompt: "-1", completion: "-1" } })], providers, privateOffers: [offer("acme")] });
  assert.equal(unpriced.length, 2);
  assert.deepEqual((await act(async () => unpriced))[0].models.map((each) => each.id), ["maker/one"], "one with no price is left out, and never stops the list");
  const lines = [];
  t.mock.method(console, "log", (line) => lines.push(line));
  assert.equal((await act(async () => { throw new Error("down"); }))[1], 409);
  assert.ok(lines.some((line) => line.includes("openrouter_unread")));
  assert.equal((await act(async () => [], { scopes: [] }))[1], 403);
  assert.equal(askOfBody({ op: "openrouter-models", bot: "ledger", secret: "x" }), null);
});
