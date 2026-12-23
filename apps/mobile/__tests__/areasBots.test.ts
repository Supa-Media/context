/**
 * THE BOTS AND MAIL VIEWS READ BOTS AND THEIR CONVERSATIONS FROM THE NOTES (`areas/bots.ts`).
 *
 * The owner, 2026-11-25: "how can I view all the bots we have, view the conversations happening across bots, and maybe
 * even talk to a bot directly inside of context". A bot is a card in `bots/<bot>/about.md` (or an older `people/`
 * card that says `bot:`); a conversation is one mail note, in an area's `mail/` or a bot's own.
 */

import { describe, expect, test } from "@jest/globals";
import { botMailNote, botsOf, conversationsOf, mailOfBot, routinesOfBot, withHooks } from "../features/console/files/folderPage/areas/bots";
import { actingLabel } from "../features/console/files/folderPage/areas/seat";
import { capWords, threadPathsFor } from "../features/console/files/folderPage/areas/BotsPage";
import type { ListNote } from "../features/console/files/listBlock/model";
import { botLabel } from "@context/shared/src/areaBots.cjs";

const note = (path: string, properties: Record<string, string | readonly string[]> = {}): ListNote => ({ path, properties, updatedAt: 1_000 });

const NOTES: ListNote[] = [
  note("areas/about.md", { agents: ["Grok Bot", "Socials", "Pipeline"] }),
  note("areas/bots/about.md", { area: "false" }),
  note("areas/bots/grok-bot/about.md", { holder: "Grok Bot", kind: "agent", bot: "grok", belongs_to: "@nora", reach: "webhook", works_in: ["areas/operations/scorecard · 20%", "areas/growth"] }),
  note("areas/bots/socials/about.md", { holder: "Socials", kind: "agent", bot: "muse", belongs_to: "@wren" }),
  note("areas/people/pipeline.md", { holder: "Pipeline", kind: "agent", bot: "instinct", belongs_to: "@nora" }),
  note("areas/people/dev2.md", { kind: "person", phone: "+1 555 010 0177" }),
  note("areas/operations/about.md", { owner: "@nora" }),
  note("areas/operations/scorecard/about.md", { owner: "Grok Bot" }),
  note("areas/operations/scorecard/routines/weekly/score-every-area.md", { at: "9:00 am", on: "monday" }),
  note("areas/operations/scorecard/mail/nora.md"),
  note("areas/operations/scorecard/mail/socials.md"),
  note("areas/growth/about.md", { owner: "@wren", delegate: "Socials" }),
  note("areas/growth/mail/grok-bot.md"),
  note("areas/finance/about.md", { owner: "@nora", delegate: "Grok Bot" }),
  note("areas/bots/grok-bot/mail/nora.md"),
];

describe("bots", () => {
  const bots = botsOf("areas", NOTES, "@nora");

  test("every bot card, in bots/ or an older people/ card, theirs first; a person's card is no bot", () => {
    expect(bots.map((bot) => bot.name)).toEqual(["Grok Bot", "Pipeline", "Socials"]);
    expect(bots.map((bot) => bot.mine)).toEqual([true, true, false]);
    expect(bots[1]!.card.path).toBe("areas/people/pipeline.md");
  });

  test("a bot its person's own card names is their executive assistant there; any other bot only acts for them", () => {
    const with_ = (delegate: string) => botsOf("areas", [...NOTES, note("areas/people/nora.md", { kind: "person", delegate })], "@nora")[0]!.areas[0]!;
    expect(with_("Grok Bot").assistant).toBe(true);
    expect(with_("Pipeline").assistant).toBeUndefined();
    expect(actingLabel("Grok Bot · Main assistant", { assistant: "Grok Bot" })).toBe("Executive assistant");
    expect(actingLabel("Socials", { assistant: "Grok Bot" })).toBe("Acts for owner");
    expect(actingLabel("Socials", null)).toBe("Acts for owner");
    expect(actingLabel(null, null)).toBe("Executive assistant");
  });

  test("the areas it holds, with its cap on each, and no cap where its card gives no number", () => {
    const grok = bots[0]!;
    expect(grok.areas).toEqual([
      { folder: "areas/finance", title: "Finance", role: "delegate", cap: null, modes: [], actsFor: "@nora" },
      { folder: "areas/operations/scorecard", title: "Scorecard", role: "owner", cap: 20, modes: [] },
    ]);
    expect(capWords(grok)).toBe("20% of its week here");
    expect(capWords(bots[2]!)).toBe("No caps");
  });

  // Dev, 2026-11-27: "these bots say they setup their webhooks but it still shows as setup in mail".
  test("a bot with a saved webhook is reached by it, whatever its card's reach says", () => {
    // Pipeline and Socials are Instinct and Muse bots with no reach on their cards, so they check in, their apps' way (`botApps.cjs`).
    expect(bots.map((bot) => bot.card.reach)).toEqual(["webhook", "mail", "mail"]);
    expect(withHooks(bots, new Set(["socials"])).map((bot) => bot.card.reach)).toEqual(["webhook", "mail", "webhook"]);
    expect(withHooks(bots, undefined).map((bot) => bot.card.reach)).toEqual(["webhook", "mail", "mail"]);
  });

  test("a card with no reach is reached its app's way: Grok by webhook, Muse and Instinct by checking in", () => {
    // Dev, 2026-11-27: "grokbot we know has webhooks so thats the most reliable, but for things like muse, instinct etc
    // it might be a little tough".
    const card = (bot: string) => botsOf("areas", [{ path: "bots/x/about.md", properties: { holder: "X", kind: "agent", bot } }], "@nora")[0]!.card.reach;
    expect(card("grok")).toBe("webhook");
    expect(card("muse")).toBe("mail");
    expect(card("instinct")).toBe("mail");
  });

  // Dev2, 2026-12-04: "the bot types for these are not accurate, please make one for Hermes Bots, Claude Projects,
  // Antigravity Threads, and in general just allow an open type"; "weird that everything falls back to grokbot".
  test("a card's type is shown as its app's label, or as written when it is an open type, and never falls back to Grok", () => {
    const shown = (bot: string) => {
      const card = botsOf("areas", [{ path: "bots/x/about.md", properties: { holder: "X", kind: "agent", bot } }], "@nora")[0]!.card;
      return { kind: card.bot, label: botLabel(card.bot) };
    };
    expect(shown("hermes")).toEqual({ kind: "hermes", label: "Hermes bot" });
    // Claude Projects are no longer offered (Dev, 2026-12-12): an old card's word reads as a type of its own.
    expect(shown("claude")).toEqual({ kind: "claude", label: "claude" });
    expect(shown("Antigravity thread")).toEqual({ kind: "antigravity", label: "Antigravity thread" });
    expect(shown("Codex thread")).toEqual({ kind: "Codex thread", label: "Codex thread" });
    expect(shown("")).toEqual({ kind: "", label: "" });
  });

  test("its mail, its own folder's note, and the routines of the areas it holds", () => {
    const grok = bots[0]!;
    const talks = conversationsOf("areas", NOTES, bots, "@nora");
    expect(mailOfBot(grok, talks).map((each) => each.path).sort()).toEqual([
      "areas/bots/grok-bot/mail/nora.md",
      "areas/growth/mail/grok-bot.md",
      "areas/operations/scorecard/mail/nora.md",
      "areas/operations/scorecard/mail/socials.md",
    ]);
    expect(botMailNote(grok, "@nora")).toBe("areas/bots/grok-bot/mail/nora.md");
    expect(routinesOfBot(grok, "areas", NOTES)).toEqual([
      { path: "areas/operations/scorecard/routines/weekly/score-every-area.md", name: "Score every area", how: "weekly", area: "Scorecard" },
    ]);
  });

  // The page read every bot's mail in full as it opened (up to 60 notes) though only an open bot's panel draws it
  // (Dev, 2026-12-01: the bots page loads "super slow"). SABOTAGE: return every conversation's path → this fails.
  test("the page reads no mail until a bot is open, then only that bot's", () => {
    const talks = conversationsOf("areas", NOTES, bots, "@nora");
    expect(threadPathsFor(undefined, talks)).toEqual([]);
    for (const bot of bots) expect(threadPathsFor(bot, talks).sort()).toEqual(mailOfBot(bot, talks).map((each) => each.path).sort());
    expect(bots.some((bot) => threadPathsFor(bot, talks).length < talks.length)).toBe(true);
  });

  test("a conversation says who is on each side, whether both are bots, and whether it is the reader's", () => {
    const talks = conversationsOf("areas", NOTES, bots, "@nora");
    const byPath = new Map(talks.map((each) => [each.path, each]));
    expect(byPath.get("areas/operations/scorecard/mail/socials.md")).toMatchObject({ sender: "socials", with: "Grok Bot", botToBot: true, mine: false, placeTitle: "Scorecard mail" });
    expect(byPath.get("areas/growth/mail/grok-bot.md")).toMatchObject({ with: "Socials", botToBot: true });
    expect(byPath.get("areas/bots/grok-bot/mail/nora.md")).toMatchObject({ with: "Grok Bot", botToBot: false, mine: true, placeTitle: "Grok Bot's mail" });
  });

  /**
   * A BOT WHOSE CARD SAYS LONGER WORDS THAN ITS FOLDER IS STILL ITS PERSON'S, AND STILL HOLDS ITS AREAS.
   *
   * The owner, 2026-11-26: "can you fix this issue where there is an orphaned bot". Tex Quality answered the refresh
   * ask by writing "Tex Quality · Tex reply quality" on `bots/tex-quality/about.md`; the page looked its card up again
   * by those words, found none, and drew it as nobody's, mail-reached, holding no area. The folder names the bot, as
   * the gateway's mail watch already reads it (`cardFolderBot`).
   */
  test("a card's holder words that differ from its folder keep its person, reach and areas", () => {
    const notes = [
      ...NOTES,
      note("bots/tex-quality/about.md", { holder: "Tex Quality · Tex reply quality", kind: "agent", bot: "grok", belongs_to: "@nora", reach: "webhook" }),
      note("areas/answer-quality/about.md", { owner: "@wren", delegate: "Tex Quality" }),
      note("bots/tex-quality/mail/nora.md"),
      note("areas/answer-quality/mail/nora.md"),
    ];
    const all = botsOf("areas", notes, "@nora");
    const tq = all.find((bot) => bot.slug === "tex-quality")!;
    expect(tq).toMatchObject({ name: "Tex Quality · Tex reply quality", whose: "@nora", mine: true, mailFolder: "bots/tex-quality/mail" });
    expect(tq.card).toMatchObject({ path: "bots/tex-quality/about.md", reach: "webhook", belongsTo: "@nora" });
    expect(tq.areas.map((area) => [area.folder, area.role])).toEqual([["areas/answer-quality", "delegate"]]);
    const talks = conversationsOf("areas", notes, all, "@nora");
    expect(mailOfBot(tq, talks).map((each) => each.path).sort()).toEqual(["areas/answer-quality/mail/nora.md", "bots/tex-quality/mail/nora.md"]);
  });
});

// Dev2, 2026-11-28: bots grouped by owner. Nora's Muse and Wren's Muse are two bots, each with its own areas and mail.
describe("two owners' bots of one name", () => {
  const MUSES: ListNote[] = [
    note("areas/about.md", { agents: ["Muse"] }),
    note("bots/nora/muse/about.md", { holder: "Muse", kind: "agent", bot: "muse", belongs_to: "@nora" }),
    note("bots/wren/muse/about.md", { holder: "Muse", kind: "agent", bot: "grok", mail_name: "muse-wren", belongs_to: "@wren" }),
    note("bots/wren/beth/about.md", { holder: "Beth", kind: "agent", bot: "grok" }),
    note("areas/operations/about.md", { owner: "@nora", delegate: "Muse" }),
    note("areas/growth/aeo/about.md", { owner: "Muse (@wren)" }),
    note("areas/growth/aeo/mail/nora.md"),
    note("bots/wren/muse/mail/nora.md"),
    note("bots/nora/muse/mail/kim.md"),
  ];
  const bots = botsOf("areas", MUSES, "@wren");
  const by = (slug: string) => bots.find((bot) => bot.slug === slug)!;

  test("each is its own bot, shown with its owner only where the name is shared", () => {
    expect(bots.map((bot) => bot.slug).sort()).toEqual(["beth", "muse", "muse-wren"]);
    expect(by("muse-wren").shown).toBe("Wren's Muse");
    expect(by("muse").shown).toBe("Nora's Muse");
    expect(by("beth").shown).toBe("Beth");
    expect(by("beth").whose).toBe("@wren");
    expect(by("muse-wren").mine).toBe(true);
  });

  test("an owner line naming Wren's Muse is its area; plain Muse stays Nora's", () => {
    expect(by("muse-wren").areas.map((area) => area.folder)).toEqual(["areas/growth/aeo"]);
    expect(by("muse").areas.map((area) => area.folder)).toEqual(["areas/operations"]);
  });

  test("each one's own mail is its own", () => {
    const conversations = conversationsOf("areas", MUSES, bots, "@wren");
    expect(mailOfBot(by("muse-wren"), conversations).map((each) => each.path).sort()).toEqual(["areas/growth/aeo/mail/nora.md", "bots/wren/muse/mail/nora.md"]);
    expect(mailOfBot(by("muse"), conversations).map((each) => each.path)).toEqual(["bots/nora/muse/mail/kim.md"]);
    expect(conversations.find((each) => each.path === "bots/wren/muse/mail/nora.md")?.placeTitle).toBe("Wren's Muse's mail");
  });
});
