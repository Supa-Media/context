/**
 * OpenRouter's models as the Model row lists them (Seyi, 2026-12-27: "select from any of the openrouter supported
 * models"): the gateway's `openrouter-models` answer, read and searched. Which companies serve one, and which offers are
 * private, is decided there (`apps/mcp/src/botRunner/openRouterCatalog.js`).
 */

export interface OpenRouterModel {
  readonly id: string;
  readonly name: string;
  readonly maker: string;
  /** A US company that OpenRouter lists as keeping nothing serves it. Otherwise its host may be elsewhere, or keep notes. */
  readonly private: boolean;
  /** Dollars per million tokens. */
  readonly inPerM: number;
  readonly outPerM: number;
}

const record = (value: unknown): Record<string, unknown> | null => (value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null);

/** The models in the gateway's answer, or null for one that lists none it can read. */
export function openRouterModelsOf(body: unknown): OpenRouterModel[] | null {
  const said = record(body)?.models;
  if (!Array.isArray(said)) return null;
  const models = said.flatMap((each) => {
    const raw = record(each);
    const price = record(raw?.price);
    if (typeof raw?.id !== "string" || typeof price?.inPerM !== "number" || typeof price.outPerM !== "number") return [];
    return [{ id: raw.id, name: typeof raw.name === "string" && raw.name !== "" ? raw.name : raw.id, maker: typeof raw.maker === "string" ? raw.maker : "", private: raw.private === true, inPerM: price.inPerM, outPerM: price.outPerM }];
  });
  return models.length === 0 ? null : models;
}

/** The models whose name, maker or id has every word typed, the bot's own first while nothing is typed. */
export function findModels(models: readonly OpenRouterModel[], typed: string, own: string): readonly OpenRouterModel[] {
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...models.filter((model) => model.id === own), ...models.filter((model) => model.id !== own)];
  return models.filter((model) => {
    const text = `${model.name} ${model.maker} ${model.id}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

/** "$0.045": cents, and a third place where a cheap model's price needs it. */
const dollarWords = (amount: number) => {
  const exact = Math.round(amount * 1000) / 1000;
  return `$${Number.isInteger(exact) ? exact : exact.toFixed(Number.isInteger(Math.round(exact * 1000) / 10) ? 2 : 3)}`;
};
export const openRouterPrice = (model: OpenRouterModel) => `${dollarWords(model.inPerM)} / ${dollarWords(model.outPerM)}`;

export const KEEPS_WORDS = "Host may keep notes";
export const PRIVATE_NOTE = "Runs only at US companies listed as keeping nothing.";
export const OPEN_NOTE = "Its host may be outside the US, or keep the notes this bot reads.";
export const GONE_NOTE = "OpenRouter doesn’t offer this bot’s model now. Pick another.";
