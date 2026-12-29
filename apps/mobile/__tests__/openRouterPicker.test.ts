/** The model list of a bot on an OpenRouter key: what the gateway's answer reads as, and what a search finds. */
import { expect, test } from "@jest/globals";
import { findModels, openRouterModelsOf, openRouterPrice } from "../features/console/files/folderPage/areas/openRouterModels";
import { botRunIOOver } from "../features/console/files/folderPage/areas/useBotRunIO";

const price = (inPerM: number, outPerM: number) => ({ inPerM, outPerM });
const ANSWER = {
  on: true,
  models: [
    { id: "moonshotai/kimi-k3", name: "Kimi K3", maker: "MoonshotAI", private: true, price: price(3, 15) },
    { id: "z-ai/glm-5.4", name: "GLM 5.4", maker: "Z.ai", price: price(0.045, 4.4) },
    { id: "maker/no-price", name: "No price", maker: "Maker", private: true },
  ],
};

test("a model that doesn't say it is private is never read as private, and one with no price isn't listed", () => {
  const models = openRouterModelsOf(ANSWER)!;
  expect(models.map((model) => [model.id, model.private])).toEqual([["moonshotai/kimi-k3", true], ["z-ai/glm-5.4", false]]);
  expect(models.map(openRouterPrice)).toEqual(["$3 / $15", "$0.045 / $4.40"]);
  for (const body of [null, {}, { on: false }, { models: [] }, { models: "all" }, { models: [{ id: 1 }] }]) expect(openRouterModelsOf(body)).toBeNull();
});

test("a search matches every word in a name, maker or id, and the bot's own model leads until one is typed", () => {
  const models = openRouterModelsOf(ANSWER)!;
  const ids = (typed: string) => findModels(models, typed, "z-ai/glm-5.4").map((model) => model.id);
  expect(ids(" ")).toEqual(["z-ai/glm-5.4", "moonshotai/kimi-k3"]);
  expect(ids("moonshot K3")).toEqual(["moonshotai/kimi-k3"]);
  expect(ids("z-ai")).toEqual(["z-ai/glm-5.4"]);
  expect(ids("kimmy")).toEqual([]);
});

test("the list is asked of the gateway, and a refusal is no list", async () => {
  const asked: unknown[] = [];
  const io = (status: number, body: unknown) => botRunIOOver(async (ask) => (asked.push(ask), { status, body }));
  expect(await io(200, ANSWER).openRouterModels!("ada")).toHaveLength(2);
  expect(asked).toEqual([{ op: "openrouter-models", bot: "ada" }]);
  expect(await io(409, { error: "refused", message: "Models didn’t load. Try again." }).openRouterModels!("ada")).toBeNull();
});
