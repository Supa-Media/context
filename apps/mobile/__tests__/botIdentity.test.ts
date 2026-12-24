/**
 * @jest-environment jsdom
 */

/**
 * A bot is drawn by its own name and picture wherever a surface says who did something (Seyi, 2026-12-03: "bots aren't
 * commenting as their identity and instead commenting as their models ... i need pictures and names"): the comment
 * cards, the activity sentence, the folder header's faces and the note's last-change line. The gateway signs a bot's
 * comments and activity lines with the bot's own short name (`apps/mcp/test/commentBotIdentity.test.mjs`); these are the
 * readings of that name.
 *
 * ## Sabotage record
 *
 *   `avatar` always drawing the robot                              → "a comment signed with a bot's name wears its logo"
 *   `actorOf` ignoring `entry.bot`                                 → "the folder header names the bot"
 *   `whoSaid` ignoring `entry.bot`                                 → "the note's last-change line names the bot"
 *   `botKey` keeping the `·` suffix                                → "a card's long name finds the bot"
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { BotAvatar } from "../features/console/faces/BotAvatar";
import { botsFrom, keptBots } from "../features/console/faces/useBotDirectory";
import { botFaceMap, setBotsPending, botIdentityFor, clearBots, setBotFaceMap, setBots, setBotSrc } from "../features/console/faces/botIdentity";
import { avatar, message } from "../features/console/files/comments/dom";
import { folderActivity } from "../features/console/home/folderHead";
import { lastChangeOf } from "../features/console/activity/lastChange";
import { rowText, type ActivityEntry } from "../features/console/activity/activity";

afterEach(() => clearBots());

const LOGO = "data:image/png;base64,AAAA";

function directory() {
  setBots([
    { name: "Steve Jobs", keys: ["Steve Jobs", "steve-jobs", "steve-jobs-nora"] },
    { name: "Billy", keys: ["Billy", "billy"] },
  ]);
  setBotSrc("billy", LOGO);
}

describe("a face while its picture is on the way", () => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const drawn = async (steps: (() => void)[]) => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const now = () => host.querySelector("[data-testid]")?.getAttribute("data-testid");
    await act(async () => root.render(createElement(BotAvatar, { bot: { name: "Billy", src: null }, size: 36 })));
    const seen = [now()];
    for (const step of steps) {
      await act(async () => step());
      seen.push(now());
    }
    act(() => root.unmount());
    return seen;
  };
  const billy = (pictured: boolean) => () => setBots([{ name: "Billy", keys: ["billy"], pictured }]);

  test("a bot with a picture is a plain circle until it lands, and never a character first", async () => {
    setBotsPending(true);
    expect(await drawn([billy(true)])).toEqual(["bot-avatar-waiting", "bot-avatar-waiting"]);
  });
  test("a bot with none, one whose picture can't be read, and a name no bot has are characters", async () => {
    setBotsPending(true);
    expect(await drawn([billy(false)])).toEqual(["bot-avatar-waiting", "bot-avatar-drawn"]);
    expect(await drawn([billy(true), () => setBotSrc("billy", null)])).toEqual(["bot-avatar-drawn", "bot-avatar-waiting", "bot-avatar-drawn"]);
    clearBots();
    setBotsPending(true);
    expect(await drawn([() => setBotsPending(false)])).toEqual(["bot-avatar-waiting", "bot-avatar-drawn"]);
  });
  test("a card that no longer names a picture loses the one it had", () => {
    directory();
    setBots([{ name: "Billy", keys: ["billy"], pictured: false }]);
    expect(botIdentityFor("billy")?.src).toBeNull();
  });
  test("what a tab keeps is bounded, and only pictures of its own are drawn from it", () => {
    const cards = ["a", "b", "c"].map((name) => ({ name, keys: [name], pictured: true }));
    const kept = keptBots(cards, (card) => LOGO + (card.name === "b" ? "A".repeat(2_000_000) : ""));
    expect(kept.map((each) => each.src)).toEqual([LOGO, null, LOGO]);
    expect(botsFrom(JSON.parse(JSON.stringify(kept)))).toEqual(kept);
    for (const other of [null, {}, [{ name: "a" }], [{ name: "a", keys: ["a"], src: "https://elsewhere.example/a.png" }]]) expect(botsFrom(other)).toBeNull();
  });
});

describe("the directory", () => {
  test("a name finds its bot by any word the bot answers to, and a card's long name finds the bot", () => {
    directory();
    expect(botIdentityFor("Steve Jobs")?.name).toBe("Steve Jobs");
    expect(botIdentityFor("steve-jobs-nora")?.name).toBe("Steve Jobs");
    expect(botIdentityFor(" BILLY ")?.src).toBe(LOGO);
    expect(botIdentityFor("Billy · Reviewer")?.name).toBe("Billy");
  });

  test("an app's name, a person and nobody are not bots", () => {
    directory();
    expect(botIdentityFor("Cursor")).toBeUndefined();
    expect(botIdentityFor("Claude")).toBeUndefined();
    expect(botIdentityFor(null)).toBeUndefined();
  });

  test("a logo read later is kept when the cards are read again", () => {
    directory();
    setBots([{ name: "Billy", keys: ["Billy", "billy"] }]);
    expect(botIdentityFor("billy")?.src).toBe(LOGO);
  });

  test("the web view is handed the same directory", () => {
    directory();
    const wire = JSON.parse(JSON.stringify(botFaceMap()));
    clearBots();
    expect(botIdentityFor("billy")).toBeUndefined();
    setBotFaceMap(wire);
    expect(botIdentityFor("billy")).toEqual({ name: "Billy", src: LOGO });
    expect(botIdentityFor("steve-jobs")).toEqual({ name: "Steve Jobs", src: null });
  });
});

describe("a comment's author", () => {
  test("a comment signed with a bot's name wears its logo", () => {
    directory();
    const node = avatar("Billy");
    expect(node.className).toContain("cm-cmt-av-bot");
    expect(node.querySelector("img")?.getAttribute("src")).toBe(LOGO);
  });

  test("a bot with no logo yet wears a brush drawing, not a letter, and a delegate's reply is still the bot's", () => {
    directory();
    expect(avatar("Steve Jobs").textContent).toBe("");
    expect(avatar("Steve Jobs").querySelector("img")?.getAttribute("src")).not.toBe(LOGO);
    expect(avatar("Billy for @tess").querySelector("img")?.getAttribute("src")).toBe(LOGO);
  });

  test("an app's name is still the robot, and a person is still a face", () => {
    directory();
    expect(avatar("Cursor").className).toContain("cm-cmt-av-agent");
    expect(avatar("@nora").className).not.toContain("cm-cmt-av-bot");
  });

  test("a bot's name is not tagged 'agent'; an app's is", () => {
    directory();
    expect(message("Billy", "2026-12-04T04:00:00.000Z", "hi").querySelector(".cm-cmt-tag")).toBeNull();
    expect(message("Cursor", "2026-12-04T04:00:00.000Z", "hi").querySelector(".cm-cmt-tag")?.textContent).toBe("agent");
  });
});

const NOW = Date.UTC(2026, 11, 4, 5);
const entry = (overrides: Partial<ActivityEntry>): ActivityEntry => ({
  at: new Date(NOW - 14 * 60_000).toISOString(),
  kind: "revised",
  paths: ["areas/billy/about.md"],
  n: 1,
  vis: "team",
  by: "@wren",
  via: "Cursor",
  note: null,
  ...overrides,
});

describe("activity lines", () => {
  test("the sentence names the bot, not '@wren's Cursor'", () => {
    // Unbound, it is its person, never the app (Seyi, 2026-12-03).
    expect(rowText(entry({})).title).toMatch(/^@wren changed/);
    expect(rowText(entry({})).title).not.toMatch(/Cursor/);
    expect(rowText(entry({ bot: "Billy" })).title).toMatch(/^Billy changed/);
  });

  // Seyi, 2026-12-05: an unbound connection's line is its person's, "@wren", never "Cursor".
  test("the folder header names the bot, and counts it once beside its person's own line", () => {
    const view = folderActivity([entry({ bot: "Billy" }), entry({ bot: "Billy" }), entry({ bot: "Steve Jobs" }), entry({ via: null })], "areas", NOW);
    expect(view.latest?.actor).toMatchObject({ name: "Billy", bot: "Billy", agent: true });
    expect(view.actors.map((actor) => actor.name)).toEqual(["Billy", "Steve Jobs", "@wren"]);
    // The same person's connection bound as no bot is not their own hand.
    const unbound = folderActivity([entry({ bot: "Billy" }), entry({})], "areas", NOW);
    expect(unbound.actors.map((actor) => actor.name)).toEqual(["Billy", "@wren (unbound)"]);
  });

  test("the note's last-change line names the bot", () => {
    expect(lastChangeOf([entry({ bot: "Billy" })], "areas/billy/about.md", "@wren", NOW)?.text).toMatch(/^Billy changed this/);
    // Sabotage: `whoSaid` returning the client for the reader's own agent again fails this.
    expect(lastChangeOf([entry({})], "areas/billy/about.md", "@wren", NOW)?.text).toMatch(/^@wren changed this/);
  });
});
