/**
 * The bots folder is `bots/` at the top of the workspace wherever the Areas folder is (Dev2 moved Areas under
 * `organization/` on 2026-12-16). The app derived it as the Areas folder's sibling, `organization/bots`, so the bots
 * page and every bot's folder fell back to a plain folder that never drew the bots.
 *
 * Sabotage: putting the sibling rule back in `botsFolder` fails every case with a nested Areas folder.
 */

import { describe, expect, test } from "@jest/globals";
import { botsFolder, botsFolderOfBot, isBotCardPath } from "../features/console/files/folderPage/areas/seat";
import { botsShelfOf } from "../features/console/files/folderPage/areas/useBotsFolder";

const NESTED = "organization/areas";

describe("the bots folder, with Areas moved into another folder", () => {
  test("stays at the top", () => {
    expect(botsFolder(NESTED)).toBe("bots");
    expect(botsFolder("areas")).toBe("bots");
  });

  test("the bots page and a bot's folder are still drawn as bots", () => {
    expect(botsShelfOf(NESTED, "bots")).toEqual({ bot: null });
    expect(botsShelfOf(NESTED, "bots/owner-a/helper-bot")).toEqual({ bot: "bots/owner-a/helper-bot" });
    expect(botsShelfOf(NESTED, "organization/bots")).toBeNull();
  });

  test("a card at the top is a bot card", () => {
    expect(isBotCardPath(NESTED, "bots/owner-a/helper-bot/about.md")).toBe(true);
    expect(botsFolderOfBot(NESTED, "bots/helper-bot")).toBe("bots");
  });
});
