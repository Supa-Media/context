/**
 * @jest-environment jsdom
 */

/**
 * BOTS LIVE IN THEIR OWN FOLDER BESIDE THE AREAS, AND WRITING TO A BOT IS MAIL.
 *
 * The owner, 2026-11-25, approving the prototype: "make it clear in the UI that its not a chat, and that its mail,
 * because we wont be able to see into its thinking, stream, etc"; then "top level bots yes", in place of the Areas
 * folder's Bots and Mail tabs. `bots/` lists every bot, a press shows it in the side panel with what it did, where it
 * works and its caps (only its person changes those), its routines and its mail, and a box that says it is mail.
 * `bots/<bot>/` is that bot's page. A card still in the Areas folder's old `bots/` is read where it is.
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Grok Bot's webhook is saved, so Context can reach it; Socials has none (`botHookList`, read by every member).
const HOOKS = [{ bot: "grok-bot", host: "bot.example.com", headerEnds: null, setByName: "nora", lastCallAt: null, lastCallOk: null, lastCallStatus: null, canReplace: true }];
jest.mock("convex/react", () => ({
  useQuery: (ref: unknown) => ((jest.requireActual("convex/server") as { getFunctionName: (ref: unknown) => string }).getFunctionName(ref).endsWith("botHookList") ? HOOKS : []),
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The app's note read (`useReadNote`) is Convex's `files.readNote` with the reads flag off: answered by this test's own
// `useAction` for it.
jest.mock("../features/console/files/useReadNote", () => ({
  useReadNote: () =>
    (jest.requireMock("convex/react") as { useAction: (ref: unknown) => unknown }).useAction(
      (require("@context/convex/_generated/api") as { api: { functions: { files: { readNote: unknown } } } }).api.functions.files.readNote,
    ),
}));
jest.mock("../features/agent/useConsoleGrant", () => ({
  useConsoleGrant: () => async () => {
    throw new Error("No fixture gateway session");
  },
}));

import type { ListNote } from "../features/console/files/listBlock/model";
import type { FolderListing } from "../features/console/files/types";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { BOT_CHECK_MS, checkHealth, firstMailNote, threadOf } from "../features/console/files/folderPage/areas/areaMail";
import { resetAppearanceForTests } from "../features/design/appearance";
import { resetRefreshes } from "../features/console/files/folderPage/areas/refreshBot";
import { all, entry, host, mount, one, press, strip, unmountAll, windowOf, type Write } from "./projectPage/fixtures";

const NOTES: ListNote[] = [
  { path: "areas/about.md", properties: { agents: ["Grok Bot", "Socials"] } },
  { path: "areas/bots/about.md", properties: { area: "false" } },
  { path: "bots/grok-bot/about.md", properties: { holder: "Grok Bot", kind: "agent", bot: "grok", belongs_to: "@nora", reach: "webhook", works_in: ["areas/scorecard · 20%"] } },
  // Still where bots lived first, inside the Areas folder.
  { path: "areas/bots/socials/about.md", properties: { holder: "Socials", kind: "agent", bot: "muse", belongs_to: "@wren" } },
  { path: "areas/scorecard/about.md", properties: { owner: "Grok Bot" } },
  { path: "areas/scorecard/mail/socials.md", properties: {} },
  { path: "areas/growth/about.md", properties: { owner: "@wren", delegate: "Socials" } },
];

const BODIES: Record<string, string> = {
  "areas/scorecard/mail/socials.md": "# Mail with Grok Bot\n\n```mail\n- 2026-11-25T20:00:00.000Z socials (Grok) to everyone: Growth's number is in.\n- 2026-11-25T20:05:00.000Z grok-bot (Grok) to everyone [used 3%]: Thanks, scored it.\n```\n",
};

const AREAS: FolderListing = {
  path: "areas",
  folderDefault: "team",
  entries: [entry("folder", "areas/scorecard"), entry("folder", "areas/growth"), entry("folder", "areas/bots")],
  truncated: false,
  manifestUsable: true,
};
const BOTS: FolderListing = { path: "bots", folderDefault: "team", entries: [entry("folder", "bots/grok-bot")], truncated: false, manifestUsable: true };
const GROK: FolderListing = { path: "bots/grok-bot", folderDefault: "team", entries: [entry("file", "bots/grok-bot/about.md")], truncated: false, manifestUsable: true };

beforeEach(() => {
  forgetViews();
  resetRefreshes();
});
afterEach(unmountAll);

async function typeInto(input: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("The bots folder", () => {
  test("the Areas folder has only List and Chart, and its old bots folder is never drawn as an area", async () => {
    windowOf(1440);
    await mount(host([], { notes: NOTES, bodies: BODIES }), AREAS);
    await settle();
    expect(all("area-row-areas/bots")).toHaveLength(0);
    expect(all("folder-view-bots")).toHaveLength(0);
    expect(all("folder-view-talks")).toHaveLength(0);
    expect(all("folder-view-chart")).toHaveLength(1);
  });

  test("bots/ lists every bot, theirs first, wherever its card is; a press shows it, with mail that says it is mail", async () => {
    windowOf(1440);
    await mount(host([], { notes: NOTES, bodies: BODIES, files: [] }), BOTS);
    await settle();
    const view = strip(one("areas-bots-view").textContent);
    expect(view.indexOf("Grok Bot")).toBeLessThan(view.indexOf("Socials"));
    // Its caps are in its Works in tab, not on the row (Dev, 2026-12-24: one fact under a name).
    expect(view).not.toContain("of its week");
    expect(view).toContain("@wren's · only @wren can change them");
    await press(one("areas-bot-Grok Bot"));
    await settle();
    // Its activity is what it wrote in Context mail.
    expect(strip(one("bot-panel").textContent)).toContain("Thanks, scored it.");
    // No file path in the panel (Dev2, 2026-11-26: "no need to show the full path").
    await press(one("bot-panel-tab-mail"));
    expect(strip(one("bot-panel-mail-note").textContent)).toContain("Mail, not a chat.");
    expect(strip(one("bot-panel-mail-note").textContent)).not.toContain("mail/nora.md");
    // Its own bot says nothing about whose it is; where it works, with its cap, which its person sets.
    await press(one("bot-panel-tab-setup"));
    expect(strip(one("bot-panel-whose").textContent)).toBe("");
    await press(one("bot-panel-tab-works"));
    expect(all("bot-panel-area-areas/scorecard")).toHaveLength(1);
    expect(all("bot-panel-cap-Weekly cap for Scorecard")).toHaveLength(1);
  });

  test("a bot whose card says more words than its name on the agents list is drawn with its logo", async () => {
    // Dev, 2026-11-26: "Tex Quality · Tex reply quality" was drawn as a person's head in the bots list.
    windowOf(1440);
    const notes: ListNote[] = [
      { path: "areas/about.md", properties: { agents: ["Tex Quality"] } },
      { path: "bots/tex-quality/about.md", properties: { holder: "Tex Quality · Tex reply quality", kind: "agent", bot: "grok", belongs_to: "@nora", avatar: "upload-55ce2aa2414a28d4.webp" } },
    ];
    const reads: string[] = [];
    const base = host([], { notes, bodies: {}, files: [] });
    const page = { ...base, source: { ...base.source, readPicture: async (note: string, leaf: string) => (reads.push(`${note} ${leaf}`), "data:image/png;base64,AAAA") } };
    await mount(page, { ...BOTS, entries: [entry("folder", "bots/tex-quality")] });
    await settle();
    expect(reads).toContain("bots/tex-quality/about.md upload-55ce2aa2414a28d4.webp");
    expect(one("areas-bot-Tex Quality · Tex reply quality").querySelectorAll('[data-testid="owner-face-logo"]')).toHaveLength(1);
  });

  test("a bot whose card names a dark-screen logo is drawn with it in dark mode, and with its avatar in light", async () => {
    // Dev, 2026-11-27: Grok Bot's white logo vanished on a light screen; its card names a black one and a white one.
    windowOf(1440);
    const notes: ListNote[] = [
      { path: "areas/about.md", properties: { agents: ["Grok Bot"] } },
      { path: "bots/grok-bot/about.md", properties: { holder: "Grok Bot", kind: "agent", bot: "grok", belongs_to: "@nora", avatar: "upload-000000000000000b.webp", "avatar-dark": "upload-000000000000000d.webp" } },
    ];
    const drawn = async (appearance: "light" | "dark") => {
      resetAppearanceForTests({ appearance });
      const reads: string[] = [];
      const base = host([], { notes, bodies: {}, files: [] });
      const page = { ...base, source: { ...base.source, readPicture: async (_note: string, leaf: string) => (reads.push(leaf), "data:image/png;base64,AAAA") } };
      await mount(page, { ...BOTS, entries: [entry("folder", "bots/grok-bot")] });
      await settle();
      unmountAll();
      return reads;
    };
    try {
      expect(await drawn("dark")).toContain("upload-000000000000000d.webp");
      expect(await drawn("dark")).not.toContain("upload-000000000000000b.webp");
      expect(await drawn("light")).toContain("upload-000000000000000b.webp");
      expect(await drawn("light")).not.toContain("upload-000000000000000d.webp");
    } finally {
      resetAppearanceForTests();
    }
  });

  test("someone else's bot shows its caps but has no field to change them, and its mail stays beside its old card", async () => {
    windowOf(1440);
    await mount(host([], { notes: NOTES, bodies: BODIES, files: [] }), BOTS);
    await settle();
    await press(one("areas-bot-Socials"));
    await settle();
    await press(one("bot-panel-tab-mail"));
    expect(strip(one("bot-panel-mail-note").textContent)).not.toContain("socials/mail/nora.md");
    await press(one("bot-panel-tab-setup"));
    expect(strip(one("bot-panel-whose").textContent)).toBe("Only @wren changes its setup.");
    await press(one("bot-panel-tab-works"));
    expect(all("bot-panel-cap-Weekly cap for Growth")).toHaveLength(0);
  });

  test("a bot's own folder is its page, and writing to it starts a mail note there", async () => {
    windowOf(1440);
    const files: string[] = [];
    await mount(host([], { notes: NOTES, bodies: BODIES, files }), GROK);
    await settle();
    expect(all("areas-bots-view")).toHaveLength(0);
    await press(one("bot-panel-tab-setup"));
    await press(one("bot-panel-refresh"));
    await settle();
    expect(files.some((line) => line.startsWith("create bots/grok-bot/mail/nora.md\n# Mail with Grok Bot"))).toBe(true);
    // Refresh is one line naming the one call that runs the whole setup (Dev, 2026-11-27: "could we make a context mcp
    // action that makes it easier?"); its answer carries the relay routine, the picture and the check
    // (`apps/mcp/test/botLogins.test.mjs` "setup_bot").
    expect(files.join("\n")).toMatch(/setup_bot: .?"Grok Bot/);
    expect(files.join("\n")).toContain("do every step its answer lists, in order");
    expect(files.join("\n")).not.toContain("bind_bot");
    // It stays on the bot's page, says when it last went, and can go again (Dev, 2026-11-26).
    expect(all("bot-panel")).toHaveLength(1);
    expect(strip(one("bot-panel-refresh").textContent)).toBe("Refresh name and logo");
    expect(strip(one("bot-panel-refreshed").textContent)).toMatch(/^Refreshed \d{1,2}:\d{2}/);
  });

  test("Refresh on one bot says it went for that bot only, not for the next one opened", async () => {
    // Dev2, 2026-11-27: "refreshing one of my bots, updates the text for other bots to show they are refreshed as well
    // even though they aren't".
    windowOf(1440);
    const files: string[] = [];
    await mount(host([], { notes: NOTES, bodies: BODIES, files }), BOTS);
    await settle();
    await press(one("areas-bot-Grok Bot"));
    await settle();
    await press(one("bot-panel-tab-setup"));
    await press(one("bot-panel-refresh"));
    await settle();
    expect(all("bot-panel-refreshed")).toHaveLength(1);
    await press(one("areas-bot-Socials"));
    await settle();
    expect(strip(one("bot-panel").textContent)).toContain("Socials");
    await press(one("bot-panel-tab-setup"));
    expect(all("bot-panel-refreshed")).toHaveLength(0);
    // Back on Grok Bot, it still says when its own Refresh went.
    await press(one("areas-bot-Grok Bot"));
    await settle();
    await press(one("bot-panel-tab-setup"));
    expect(all("bot-panel-refreshed")).toHaveLength(1);
  });

  test("Refresh all mails every bot listed its setup, and each one's panel then says it went", async () => {
    // Dev2, 2026-11-27: "also maybe a refresh all button?"
    windowOf(1440);
    const files: string[] = [];
    await mount(host([], { notes: NOTES, bodies: BODIES, files }), BOTS);
    await settle();
    await press(one("bots-refresh-all"));
    await settle();
    expect(files.some((line) => line.startsWith("create bots/grok-bot/mail/nora.md\n"))).toBe(true);
    expect(files.some((line) => line.startsWith("create areas/bots/socials/mail/nora.md\n"))).toBe(true);
    expect(strip(one("bots-refresh-all-said").textContent)).toBe("Refreshed 2 bots");
    await press(one("areas-bot-Socials"));
    await settle();
    await press(one("bot-panel-tab-setup"));
    expect(all("bot-panel-refreshed")).toHaveLength(1);
  });

  test("every bot's health shows on the list for anyone, and its setup is on its own page, not its areas", async () => {
    // Dev, 2026-11-27: "I can see the health of each bot at a glance, even if I dont own the bot", and "the setup
    // options should be in the bot page".
    windowOf(1440);
    await mount(host(null, { notes: NOTES, bodies: BODIES }), BOTS);
    await settle();
    expect(strip(one("areas-bot-health-Grok Bot").textContent)).toBe("Not tried yet");
    // A card that names no webhook is a bot that checks in, and this one never has.
    expect(strip(one("areas-bot-health-Socials").textContent)).toBe("Not checking yet");
    await press(one("areas-bot-Socials"));
    await settle();
    expect(strip(one("bot-panel-health").textContent)).toContain("Not checking yet");
    // A reader sees what is saved and no way to change it.
    expect(all("bot-setup-way-check")).toHaveLength(0);
    expect(all("bot-setup-prompt")).toHaveLength(0);
  });

  test("a bot's card states how it runs, its cadence and its same-owner backup; a paused bot reads Paused", async () => {
    // Agent mail v2, change 7 (Seyi, 2026-12-05): each card states runtime, how it wakes, cadence, owner and a
    // same-owner backup; paused bots are paused, not offline.
    windowOf(1440);
    const notes = [
      ...NOTES,
      { path: "bots/ledger/about.md", properties: { holder: "Ledger", kind: "agent", bot: "claude", belongs_to: "@wren", checks_every: "15 min", backup: "Socials", paused: "true" } },
      { path: "bots/tally/about.md", properties: { holder: "Tally", kind: "agent", bot: "claude", belongs_to: "@wren", backup: "Grok Bot" } },
    ];
    await mount(host(null, { notes, bodies: BODIES }), BOTS);
    await settle();
    expect(strip(one("areas-bot-health-Ledger").textContent)).toBe("Paused");
    await press(one("areas-bot-Ledger"));
    await settle();
    expect(strip(one("bot-panel-health").textContent)).toBe("Paused, it isn't expected to check in");
    await press(one("bot-panel-tab-setup"));
    expect(strip(one("bot-panel-card").textContent)).toBe("BackupSocials");
    // Another person's bot is never a backup: said so, and not used.
    await press(one("areas-bot-Tally"));
    await settle();
    await press(one("bot-panel-tab-setup"));
    expect(strip(one("bot-panel-card").textContent)).toBe("BackupGrok Bot, ignored: not @wren's bot");
    await press(one("areas-bot-Grok Bot"));
    await settle();
    await press(one("bot-panel-tab-setup"));
    expect(strip(one("bot-panel-card").textContent)).toBe("BackupNone");
  });

  test("its person picks how it reaches Context: a webhook, or checking in every 15 minutes", async () => {
    // Dev, 2026-11-27: "as long as the agent is pinging every 5 minutes it can be in good standing".
    windowOf(1440);
    const writes: Write[] = [];
    const notes = [...NOTES, { path: "bots/muse/about.md", properties: { holder: "Muse", kind: "agent", bot: "muse", belongs_to: "@nora" } }];
    const MUSE: FolderListing = { path: "bots/muse", folderDefault: "team", entries: [entry("file", "bots/muse/about.md")], truncated: false, manifestUsable: true };
    await mount(host(writes, { notes, bodies: BODIES, files: [] }), MUSE);
    await settle();
    // A card that names no webhook checks in; it never has, so its status line offers the steps, and Show it opens them.
    expect(all("bot-setup-steps")).toHaveLength(0);
    await press(one("bot-panel-show-steps"));
    expect(all("bot-setup-steps")).toHaveLength(1);
    expect(strip(one("bot-setup-reach").textContent)).toBe("Reached byChecks in every 15 min");
    await press(one("bot-setup-reach"));
    expect(one("bot-setup-way-check").getAttribute("aria-checked")).toBe("true");
    expect(all("bot-setup-hook")).toHaveLength(0);
    await press(one("bot-setup-way-webhook").firstElementChild as HTMLElement);
    await settle();
    expect(writes.some(([path, key, value]) => path === "bots/muse/about.md" && key === "reach" && value === "webhook")).toBe(true);
    expect(one("bot-setup-way-webhook").getAttribute("aria-checked")).toBe("true");
    // Its Webhook row opens to set one up by hand.
    expect(strip(one("bot-setup-hook").textContent)).toBe("WebhookNone");
    await press(one("bot-setup-hook"));
    expect(all("area-panel-hook-by-hand")).toHaveLength(1);
  });

  test("a bot with a saved webhook is reached by it, so there is no way to pick", async () => {
    windowOf(1440);
    await mount(host([], { notes: NOTES, bodies: BODIES, files: [] }), GROK);
    await settle();
    await press(one("bot-panel-tab-setup"));
    // A saved webhook is how it is reached: no Reached by row, no way to pick.
    expect(all("bot-setup-reach")).toHaveLength(0);
    expect(all("bot-setup-way-check")).toHaveLength(0);
    // One row names its host; opened, its actions, without saying the host twice.
    expect(strip(one("bot-setup-hook").textContent)).toBe("Webhookbot.example.com");
    await press(one("bot-setup-hook"));
    expect(all("area-panel-hook-test")).toHaveLength(1);
    expect(all("area-panel-hook-saved")).toHaveLength(0);
  });

  test("a bot answers when a line under its own name follows Context's setup check, read from that mail", () => {
    // Dev, 2026-11-26: "marks the connection healthy only when the reply comes from the bot's own identity within a few
    // minutes"; read from the note, so nothing about it lives in the account server.
    const sent = firstMailNote("Grok Bot", "context", "Setup check from Context: answer here with one line.", "2026-11-26T20:00:00.000Z");
    if ("error" in sent) throw new Error(sent.error);
    const at = Date.parse("2026-11-26T20:00:00.000Z");
    const check = threadOf(sent.text).check;
    expect(checkHealth(check, ["grok-bot"], at + 1000)).toBe("checking");
    expect(checkHealth(check, ["grok-bot"], at + BOT_CHECK_MS)).toBe("not answering");
    const cursor = threadOf(sent.text.replace("```\n", "- 2026-11-26T20:01:00.000Z cursor--nora (Cursor) to everyone: here\n```\n")).check;
    expect(checkHealth(cursor, ["grok-bot"], at + BOT_CHECK_MS)).toBe("not answering");
    const bot = threadOf(sent.text.replace("```\n", "- 2026-11-26T20:01:00.000Z grok-bot (Cursor) to everyone: here\n```\n")).check;
    expect(checkHealth(bot, ["grok-bot"], at + BOT_CHECK_MS)).toBe("answering");
    expect(checkHealth(threadOf("# Mail\n").check, ["grok-bot"])).toBeNull();
    // Since threads (2026-12-02) the check opens its thread with a topic in front; it is read the same.
    const threaded = firstMailNote("Grok Bot", "context", "[topic: Setup check] Setup check from Context: answer here with one line.", "2026-11-26T20:00:00.000Z");
    if ("error" in threaded) throw new Error(threaded.error);
    expect(threadOf(threaded.text).check?.at).toBe("2026-11-26T20:00:00.000Z");
  });

  test("a mail note says when Refresh last went in it", () => {
    const first = firstMailNote("Grok Bot", "nora", "Please refresh your Context setup, from your main chat:", "2026-11-26T20:44:00.000Z");
    if ("error" in first) throw new Error(first.error);
    expect(threadOf(first.text).refreshedAt).toBe("2026-11-26T20:44:00.000Z");
    const plain = firstMailNote("Grok Bot", "nora", "tell me a joke", "2026-11-26T20:44:00.000Z");
    if ("error" in plain) throw new Error(plain.error);
    expect(threadOf(plain.text).refreshedAt).toBeNull();
  });

  test("a bot is added from the bots folder's page: whose it is and its name, with its card in its own folder", async () => {
    // The owner, 2026-11-26, on this page: "no way to add new bots on this page?"
    windowOf(1440);
    const writes: Write[] = [];
    await mount(host(writes, { notes: NOTES, bodies: BODIES, files: [] }), BOTS);
    await settle();
    await press(one("bots-add"));
    await settle();
    expect(all("area-panel-add-bot")).toHaveLength(1);
    await typeInto(one("area-panel-add-bot-name"), "Finance Bot");
    await press(one("area-panel-add-bot-save"));
    await settle();
    const at = (path: string, key: string) => writes.filter(([p, k]) => p === path && k === key).map(([, , value]) => value);
    expect(at("areas/about.md", "agents").at(-1)).toBe("Grok Bot, Socials, Finance Bot");
    // In its person's own folder, with the mail name it signs with (bots grouped by owner, Dev2 2026-11-28).
    expect(at("bots/nora/finance-bot/about.md", "bot").at(-1)).toBe("grok");
    expect(at("bots/nora/finance-bot/about.md", "mail_name").at(-1)).toBe("finance-bot");
    // The reader is offered first as whose it is.
    expect(at("bots/nora/finance-bot/about.md", "belongs_to").at(-1)).toBe("@nora");
    // It holds no area until an area's Owner menu gives it one.
    expect(writes.filter(([p, k]) => p.startsWith("areas/") && k === "owner")).toEqual([]);
    expect(writes.filter(([p, k]) => p === "bots/nora/finance-bot/about.md" && /secret|token|key|password|url|webhook/i.test(k))).toEqual([]);
    expect(all("area-panel-add-bot")).toHaveLength(0);
  });

  test("adding a bot picks its app, and its card is reached that app's way", async () => {
    // Dev, 2026-11-27: "there should be a preference per bot, like grokbot we know has webhooks ... for things like
    // muse, instinct etc it might be a little tough".
    windowOf(1440);
    const writes: Write[] = [];
    await mount(host(writes, { notes: NOTES, bodies: BODIES, files: [] }), BOTS);
    await settle();
    await press(one("bots-add"));
    await settle();
    expect(one("area-panel-add-bot-app-grok").getAttribute("aria-checked")).toBe("true");
    await press(one("area-panel-add-bot-app-muse"));
    expect(strip(one("area-panel-add-bot-why").textContent)).toContain("Muse checks in every 15 minutes");
    await typeInto(one("area-panel-add-bot-name"), "Muse Bot");
    await press(one("area-panel-add-bot-save"));
    await settle();
    const at = (key: string) => writes.filter(([p, k]) => p === "bots/nora/muse-bot/about.md" && k === key).map(([, , value]) => value);
    expect(at("bot").at(-1)).toBe("muse");
    expect(at("reach").at(-1)).toBe("mail");
  });

  test("a reader who may not write sees no way to add a bot", async () => {
    windowOf(1440);
    await mount(host(null, { notes: NOTES, bodies: BODIES }), BOTS);
    await settle();
    expect(all("bots-add")).toHaveLength(0);
  });

  test("each bot is drawn with its own logo, read through its card, wherever the card is", async () => {
    // The owner, 2026-11-26, on this page: "also realizing these arent the bot logos?"
    windowOf(1440);
    const withLogos = NOTES.map((note) =>
      note.path === "bots/grok-bot/about.md" || note.path === "areas/bots/socials/about.md" ? { ...note, properties: { ...note.properties, avatar: `upload-${note.path.split("/").at(-2)}.webp` } } : note,
    );
    const pictures: string[] = [];
    const page = host([], { notes: withLogos, bodies: BODIES, files: [] });
    const withReader = { ...page, source: { ...page.source, readPicture: async (card: string, leaf: string) => (pictures.push(`${card}|${leaf}`), "data:image/webp;base64,AA") } };
    await mount(withReader, BOTS);
    await settle();
    await settle();
    expect(pictures).toEqual(expect.arrayContaining(["bots/grok-bot/about.md|upload-grok-bot.webp", "areas/bots/socials/about.md|upload-socials.webp"]));
  });
});
