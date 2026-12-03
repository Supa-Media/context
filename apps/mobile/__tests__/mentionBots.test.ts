/**
 * A comment's mention menu offers the workspace's bots by the mail name a tag reaches (`files/comments/tex/mentionBots.ts`;
 * Seyi, 2026-12-02: "can't tag bots in note comments"). The gateway half, a tag reaching the bot, is
 * `apps/mcp/test/commentTags.test.mjs`. Fake values only.
 */

import { expect, test } from "@jest/globals";
import { mentionBotsOf } from "../features/console/files/comments/tex/mentionBots";
import type { ListNote } from "../features/console/files/listBlock/model";

const note = (path: string, properties: Record<string, string> = {}): ListNote => ({ path, properties, updatedAt: 1_000 });

test("each bot card is offered once, by its mail name; people and Tex are not bots here", () => {
  const notes = [
    note("bots/grok-bot/about.md", { holder: "Grok Bot", kind: "agent", bot: "grok" }),
    note("bots/shyoh/muse/about.md", { holder: "Muse", kind: "agent", bot: "muse", mail_name: "muse-shyoh", belongs_to: "@shyoh" }),
    note("bots/tex/about.md", { holder: "Tex", kind: "agent", bot: "tex" }),
    note("areas/people/ada.md", { holder: "Ada" }),
    note("bots/grok-bot/notes.md", { holder: "Grok Bot", kind: "agent", bot: "grok" }),
  ];
  expect(mentionBotsOf("areas", notes)).toEqual([
    { handle: "@grok-bot", name: "Grok Bot", kind: "bot" },
    { handle: "@muse-shyoh", name: "Muse", kind: "bot" },
  ]);
  expect(mentionBotsOf("areas", [])).toEqual([]);
});
