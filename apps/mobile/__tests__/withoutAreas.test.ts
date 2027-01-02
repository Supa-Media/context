/** @jest-environment jsdom */
/**
 * Bots and the org chart in a build with no Areas app: `areas/` is never loaded, a bot holds no area, and the chart
 * draws its positions alone (`docs/decisions/app-and-console/areas-apart.md`).
 */
import { afterEach, expect, jest, test } from "@jest/globals";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { ListNote } from "../features/console/files/listBlock/model";

jest.mock("../features/console/files/folderPage/areasHere", () => ({ AREAS: null }));
jest.mock("../features/console/files/folderPage/areaChartHere", () => ({ AREA_CHART: null }));
const AREAS_FILES = (readdirSync(join(__dirname, "../features/console/files/folderPage/areas"), { recursive: true }) as string[]).filter((file) => /\.tsx?$/.test(file));
for (const gone of AREAS_FILES.map((file) => file.split("\\").join("/").replace(/\.tsx?$/, ""))) {
  jest.mock(`../features/console/files/folderPage/areas/${gone}`, () => {
    throw new Error("the Areas app is not in this build");
  });
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const note = (path: string, properties: ListNote["properties"]): ListNote => ({ path, properties }) as ListNote;
const NOTES = [
  note("areas/finance/about.md", { area: "true", owner: "Muse", position: "pos-1", metrics: ["Net burn · target under $600"] }),
  note("areas/finance/mail/nora.md", {}),
  note("bots/nora/muse/about.md", { holder: "Muse", kind: "agent", belongs_to: "@nora" }),
  note("bots/nora/muse/mail/nora.md", {}),
];

afterEach(() => document.body.replaceChildren());

test("a bot is still listed, holding nothing, and its own mail is still read", () => {
  const { botsOf, conversationsOf } = jest.requireActual<typeof import("../features/console/files/folderPage/bots/bots")>("../features/console/files/folderPage/bots/bots");
  const bots = botsOf("areas", NOTES, "@nora");
  expect(bots.map((bot) => [bot.name, bot.areas])).toEqual([["Muse", []]]);
  expect(conversationsOf("areas", NOTES, bots, "@nora").map((each) => each.path)).toEqual(["bots/nora/muse/mail/nora.md"]);
});
