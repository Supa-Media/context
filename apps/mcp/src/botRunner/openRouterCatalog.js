/**
 * What OpenRouter offers a bot, read live (Seyi, 2026-12-27: "we should support openrouter natively, so we can select
 * from any of the openrouter supported models"). OpenRouter sells each model from several companies, and a bot's request
 * carries its person's private notes. So a model runs only on private offers wherever it has one: a US company, in no
 * place OpenRouter names outside the US, that it lists as keeping nothing. Most companies name no place at all (63 of 91
 * US ones on 2026-12-27), so private is a promise about who holds the notes and for how long, not about where. "Safety retention" isn't
 * that: OpenRouter's `zdr: true` allows it by default, and it stores requests whether flagged or not. A model with no
 * private offer runs on what there is, and says so (`private: false`): Seyi chose all of them on 2026-12-27, told that
 * their host may be outside the US or keep the notes. None may train on them (`infra/bot-runner/src/openRouter.js`).
 *
 * The run is told the model, at most `MAX_HOSTS` offers in order, and the dearest price among them: its daily limit
 * counts with that price, so a model that can't be priced is never run (`docs/decisions/app-and-console/helper-models.md`).
 */

const BASE = "https://openrouter.ai/api/v1";
const FRESH_MS = 10 * 60_000;
const TIMEOUT_MS = 8_000;
/** Below this a bot's own instructions and tools leave too little room to work in. */
export const MIN_CONTEXT = 100_000;
/** The offers a run may use: the cheapest for a bot's text, then its backups. */
export const MAX_HOSTS = 3;
/** How long a list that can't be read again stands in: past this its prices and promises are too old to run on. */
const STALE_MS = 24 * 60 * 60_000;
/** What a bot's text is, by weight: nearly all of it is read again from cache (measured Dec 2026). */
const MIX = { inPerM: 0.05, cachePerM: 0.93, outPerM: 0.02 };
/** Parts of an offer's tag that say it may run outside the US. */
const ELSEWHERE = /^(global|(eu|europe|asia|ap|sa|me|af|ca|uk|sg|cn|jp|kr|in|au)(-.+)?)$/;
/** Parts that name a slower, dearer or interruptible way to be served. */
const OTHER_SERVICE = /^(flex|priority|fast|ultrafast|batch|spot)$/;

/** An offer that runs the model more compressed than 8 bits: used only after every one that doesn't. */
const COMPRESSED = /^[a-z]*(fp|int)[1-6]$/;

const perM = (value) => {
  const price = value === undefined || value === null || value === "" ? NaN : Number(value) * 1e6;
  return Number.isFinite(price) && price >= 0 ? price : null;
};
const partsOf = (tag) => tag.split("/").slice(1);
const listed = (value) => (Array.isArray(value) ? value : []);

/** An offer's prices per million tokens, at the dearest step where long text costs more, or null when it has none. */
function priceOf(pricing) {
  const steps = [pricing, ...listed(pricing?.overrides)];
  const most = (field) => {
    const said = steps.map((step) => perM(step?.[field])).filter((price) => price !== null);
    return said.length === 0 ? null : Math.max(...said);
  };
  const inPerM = most("prompt");
  const outPerM = most("completion");
  if (inPerM === null || outPerM === null || inPerM === 0) return null;
  // An offer that names no cache price bills cached text as new text.
  return { inPerM, outPerM, cachePerM: most("input_cache_read") ?? inPerM, cacheWritePerM: most("input_cache_write") ?? inPerM };
}

const costFor = (price) => Object.entries(MIX).reduce((sum, [field, share]) => sum + share * price[field], 0);

/** Whether a bot could run on `model` at all: it calls tools, answers in words and speaks Claude Code's format. */
const runsBots = (model) =>
  typeof model?.id === "string" && /^[a-z0-9][a-z0-9-]*\/[a-z0-9][a-z0-9._-]*$/.test(model.id) && !model.id.startsWith("openrouter/") &&
  listed(model.supported_parameters).includes("tools") && listed(model.architecture?.output_modalities).join() === "text" &&
  listed(model.endpoints).includes("/api/v1/messages") && Number(model.context_length) >= MIN_CONTEXT;

/** `offer` as `{tag, price, compressed, context}`, or null for one a bot isn't sent to: no tools, no price, too short. */
function usable(offer) {
  if (typeof offer?.tag !== "string" || !listed(offer.supported_parameters).includes("tools") || offer.service_tier) return null;
  if (partsOf(offer.tag).some((part) => OTHER_SERVICE.test(part)) || !(Number(offer.context_length) >= MIN_CONTEXT)) return null;
  const price = priceOf(offer.pricing);
  const compressed = offer.tag.split("/").some((part) => COMPRESSED.test(part)) || COMPRESSED.test(String(offer.quantization));
  return price === null ? null : { tag: offer.tag, price, compressed, context: Number(offer.context_length) };
}

/** The offers a run uses, best first, and what it is told of them: `{hosts, price, context}`. */
function chosen(offers) {
  const best = [...offers].sort((a, b) => Number(a.compressed) - Number(b.compressed) || costFor(a.price) - costFor(b.price)).slice(0, MAX_HOSTS);
  if (best.length === 0) return null;
  const dearest = (field) => Math.max(...best.map((offer) => offer.price[field]));
  return {
    hosts: best.map((offer) => offer.tag),
    price: Object.fromEntries(["inPerM", "outPerM", "cachePerM", "cacheWritePerM"].map((field) => [field, dearest(field)])),
    context: Math.min(...best.map((offer) => offer.context)),
  };
}

/**
 * Every model a bot could run on, newest first: `{id, name, maker, private, hosts, price, context}`. One with no private
 * offer has `private: false`, no `hosts` yet (`offerReader` reads them when it runs) and the price OpenRouter lists. The
 * three lists are OpenRouter's own (`/models`, `/providers`, `/endpoints/zdr`).
 */
export function catalogOf({ models, providers, privateOffers }) {
  const american = new Set(listed(providers)
    .filter((each) => each?.headquarters === "US" && listed(each.datacenters).every((place) => place === "US"))
    .map((each) => each.name));
  const safe = (offer) => american.has(offer.provider_name) && offer.safety_retention === false && !partsOf(offer.tag).some((part) => ELSEWHERE.test(part));
  const byModel = Map.groupBy(listed(privateOffers).filter((offer) => typeof offer?.tag === "string"), (offer) => offer.model_id);
  // A tag also reaches every offer whose tag begins with it (`azure` reaches `azure/global`), so all of those must be safe.
  const offersOf = (id) => {
    const all = byModel.get(id) ?? [];
    const unsafe = all.filter((offer) => !safe(offer));
    return all.filter((offer) => safe(offer) && !unsafe.some((other) => other.tag === offer.tag || other.tag.startsWith(`${offer.tag}/`))).map(usable).filter(Boolean);
  };
  return listed(models).filter(runsBots).sort((a, b) => Number(b.created) - Number(a.created)).map((model) => {
    const said = String(model.name ?? model.id);
    const at = said.indexOf(": ");
    const best = chosen(offersOf(model.id)) ?? { hosts: [], price: priceOf(model.pricing), context: Number(model.context_length) };
    return { id: model.id, name: said.slice(at < 0 ? 0 : at + 2), maker: at < 0 ? "" : said.slice(0, at), private: best.hosts.length > 0, ...best };
  });
}

async function read(path, fetcher) {
  const answer = await fetcher(`${BASE}${path}`, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  // OpenRouter has no such model any more: an answer, not a failure to read one.
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error("OpenRouter didn't answer");
  const data = (await answer.json())?.data;
  if (data === undefined || data === null) throw new Error("OpenRouter's answer couldn't be read");
  return data;
}

/** Reads the catalogue, kept for ten minutes. A read that fails answers with the last good one, or throws. */
export function catalogReader({ now = Date.now } = {}) {
  let kept = null;
  return async (fetcher = fetch) => {
    if (kept !== null && now() - kept.at < FRESH_MS) return kept.catalog;
    try {
      const [models, providers, privateOffers] = await Promise.all(["/models", "/providers", "/endpoints/zdr"].map((path) => read(path, fetcher)));
      if ([models, providers, privateOffers].some((each) => listed(each).length === 0)) throw new Error("OpenRouter's list didn't load");
      const catalog = catalogOf({ models, providers, privateOffers });
      // No private model at all is a list that changed shape or came back cut, never a reason to run every bot openly.
      if (!catalog.some((each) => each.private)) throw new Error("OpenRouter's private list couldn't be read");
      kept = { at: now(), catalog };
    } catch (error) {
      if (kept === null || now() - kept.at > STALE_MS) throw error;
    }
    return kept.catalog;
  };
}

export const readCatalog = catalogReader();

/** What a run on `id` uses: `{id, private, hosts, price, context}`, or null when nobody offers it to a bot now. Throws when it can't be read. */
export async function readOffer(id, fetcher = fetch, catalog = readCatalog) {
  const model = (await catalog(fetcher)).find((each) => each.id === id);
  if (model === undefined || model.private) return model ?? null;
  const said = await read(`/models/${id}/endpoints`, fetcher);
  if (said !== null && !Array.isArray(said.endpoints)) throw new Error("OpenRouter's offers couldn't be read");
  const offers = listed(said?.endpoints).map(usable).filter(Boolean);
  const best = chosen(offers);
  return best === null ? null : { ...model, ...best };
}
