import { expect, test } from "vitest";
import { MODELS } from "@context/shared/src/botRunner.cjs";
import { MODEL_USD_PER_MTOK } from "../functions/lib/jev/meter";

// A bot runs on the Claude model its card names, on our key. One with no price here is counted at GLM's rate, about a
// fiftieth of what Opus costs, so its person's spend would look like nothing.
test("every Claude model a bot's card may name is counted at its list price", () => {
  const claude = MODELS.filter((model) => model.provider === "anthropic");
  expect(claude.length).toBeGreaterThan(0);
  for (const { id, inPerM, outPerM } of claude) expect(MODEL_USD_PER_MTOK.get(`anthropic/${id}`), id).toMatchObject({ input: inPerM, output: outPerM });
});
