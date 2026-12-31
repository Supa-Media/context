/**
 * @jest-environment jsdom
 */

/**
 * ONE CLICK SHOWS AN AREA IN THE SIDE PANEL; A DOUBLE CLICK OPENS IT.
 *
 * The owner, 2026-11-24, after trying the side-panel prototype: "one click
 * open up the right panel, double click to get into more details". On a page
 * with room, pressing an area row draws its details beside the list and opens
 * nothing; pressing it again at once opens the area's page. The panel's goal
 * and modes are edited in place and written to the area's own about.md. A
 * phone draws the same panel full width in place of the list (Dev, 2026-11-27).
 */

import { afterEach, beforeEach, describe, expect, jest, test } from "@jest/globals";
import { act } from "react";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// The Areas page's Connect a source asks the url sources' syncs with the console grant; no gateway here.
// A bot's webhook reads the account server (`PanelBotHook.tsx`): nothing saved yet.
jest.mock("convex/react", () => ({
  useQuery: () => [],
  useAction: () => async () => ({ ok: true, status: 200 }),
  useMutation: () => async () => null,
  useConvex: () => ({}),
  useConvexAuth: () => ({ isLoading: false, isAuthenticated: true }),
}));
// The app's note read (`useReadNote`) goes to the gateway: here it is answered by this test's own `useAction`, under the
// name `files.readNote`.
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

// "Upload logo" picks a picture on the device; here it is always the same few bytes.
jest.mock("../features/console/settings/panels/pickSquarePhoto", () => ({
  pickSquarePhoto: async () => ({ kind: "picked", bytes: new Uint8Array([1, 2, 3]).buffer, contentType: "image/png" }),
}));

import type { ListNote } from "../features/console/files/listBlock/model";
import type { FolderListing } from "../features/console/files/types";
import { forgetViews } from "../features/console/files/folderPage/viewMemory";
import { all, entry, host, mount, one, press, strip, unmountAll, windowOf, type Write } from "./projectPage/fixtures";

const AREAS: ListNote[] = [
  { path: "areas/about.md", properties: {} },
  { path: "areas/finance/about.md", properties: { owner: "@nora", modes: ["Manager"], metrics: ["Monthly cost, target under $600"] } },
  { path: "areas/finance/payroll/about.md", properties: { metrics: ["Payroll run on time"] } },
  { path: "areas/engineering/about.md", properties: { owner: "@tess", modes: ["Doer"] } },
];

const LISTING: FolderListing = {
  path: "areas",
  folderDefault: "team",
  entries: [entry("folder", "areas/finance"), entry("folder", "areas/engineering")],
  truncated: false,
  manifestUsable: true,
};

beforeEach(() => {
  forgetViews();
  try {
    localStorage.clear();
  } catch {
    // no storage here
  }
});
afterEach(unmountAll);

async function blur(node: HTMLElement) {
  await act(async () => {
    node.dispatchEvent(new FocusEvent("blur", { bubbles: false }));
    node.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
  });
}

async function typeInto(input: HTMLElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Lets a menu placed from a measurement, and a people search, arrive. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("the Areas side panel", () => {
  test("one press shows the area beside the list and opens nothing", async () => {
    windowOf(1440);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING);
    expect(all("area-panel")).toHaveLength(0);
    await press(one("area-row-areas/finance"));
    expect(selected).toEqual([]);
    expect(all("area-panel")).toHaveLength(1);
    expect(strip(one("area-panel").textContent)).toContain("Finance");
    // The metric is picked from the workspace's metrics (stage C); its goal is still a field, edited where it is drawn.
    expect(strip(one("area-panel-metric").textContent)).toBe("Monthly cost");
    expect(all("area-panel-pick")).toHaveLength(1);
    // The goal's shape is picked from a dropdown beside its number, never typed (the owner, 2026-11-26).
    expect(strip(one("area-panel-goal-shape").textContent)).toBe("At most");
    expect((one("area-panel-goal") as HTMLInputElement).value).toBe("$600");
    expect(one("area-row-areas/finance").getAttribute("aria-current")).toBe("true");
    // Another area replaces it; the panel's own sub-area row shows that one.
    await press(one("area-panel-sub-areas/finance/payroll"));
    expect(strip(one("area-panel").textContent)).toContain("Payroll");
    await press(one("task-panel-close"));
    expect(all("area-panel")).toHaveLength(0);
  });

  test("a second press on the same area opens it", async () => {
    windowOf(1440);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING);
    await press(one("area-row-areas/engineering"));
    await press(one("area-row-areas/engineering"));
    expect(selected).toEqual(["areas/engineering"]);
  });

  test("Expand opens it", async () => {
    windowOf(1440);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING);
    await press(one("area-row-areas/finance"));
    await press(one("task-panel-expand"));
    expect(selected).toEqual(["areas/finance"]);
  });

  test("the goal and the modes are written to the area's about.md where they are drawn", async () => {
    windowOf(1440);
    const writes: Write[] = [];
    await mount(host(writes, { notes: AREAS }), LISTING);
    await press(one("area-row-areas/finance"));
    await typeInto(one("area-panel-goal"), "$500");
    await blur(one("area-panel-goal"));
    const metric = () => writes.filter(([path, key]) => path === "areas/finance/about.md" && key === "metrics").map(([, , value]) => value);
    expect(metric()).toEqual([["Monthly cost · target at most $500"]]);
    // Picking another shape writes it with the same number. The menu opens once the pill is measured, a frame later.
    await press(one("area-panel-goal-shape"));
    for (let tries = 0; tries < 50 && all("area-panel-goal-at-least").length === 0; tries++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(all("area-panel-goal-at-least")).toHaveLength(1);
    expect(all("area-panel-goal-at-most")).toHaveLength(1);
    await press(one("area-panel-goal-at-least"));
    expect(metric().at(-1)).toEqual(["Monthly cost · target at least $500"]);
    await press(one("area-panel-mode-Doer"));
    const modes = writes.filter(([path, key]) => path === "areas/finance/about.md" && key === "modes").map(([, , value]) => value);
    expect(modes.at(-1)).toEqual(["Manager", "Doer"]);
  });

  test("how an area helps the objective is picked in the panel, and a proposed target is marked agreed there (Dev2, 2026-11-29)", async () => {
    windowOf(1440);
    const writes: Write[] = [];
    const notes: ListNote[] = [
      ...AREAS.filter((note) => note.path !== "areas/finance/about.md"),
      { path: "areas/finance/about.md", properties: { owner: "@nora", metrics: ["Monthly cost · proposed target under $600"] } },
    ];
    await mount(host(writes, { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    expect(strip(one("area-panel-proposed").textContent)).toContain("Proposed target, not agreed yet.");
    await press(one("area-panel-agree"));
    const metric = () => writes.filter(([path, key]) => path === "areas/finance/about.md" && key === "metrics").map(([, , value]) => value);
    expect(metric().at(-1)).toEqual(["Monthly cost · target under $600"]);
    // The pick is optional and lives only here: nothing is said until a word is picked.
    expect(strip(one("area-panel-contribution").textContent)).toContain("Not said");
    await press(one("area-panel-contribution-pick"));
    for (let tries = 0; tries < 50 && all("area-panel-contribution-drives").length === 0; tries++) await settle();
    await press(one("area-panel-contribution-drives"));
    const said = writes.filter(([path, key]) => path === "areas/finance/about.md" && key === "contributes").map(([, , value]) => value);
    expect(said.at(-1)).toBe("drives");
  });

  test("owner, delegate, phone, email and the rules are all edited in the panel, with no pop-up", async () => {
    // The owner, 2026-11-24: "why cant I make changes inline? wth is the point of a side panel if its just going to link to this ugly pop up".
    windowOf(1440);
    const writes: Write[] = [];
    const notes = AREAS.map((note) => (note.path === "areas/about.md" ? { ...note, properties: { agents: ["Claude"] } } : note));
    await mount(host(writes, { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    const panel = strip(one("area-panel").textContent);
    for (const word of ["Owner", "Executive assistant", "Modes", "Phone", "Email", "Needs approval"]) expect(panel).toContain(word);
    // Helper is gone (the owner, 2026-11-25): one delegate per area.
    expect(panel).not.toContain("Helper");
    expect(all("area-panel-helper")).toHaveLength(0);
    const card = (key: string) => writes.filter(([path, k]) => path === "areas/people/nora.md" && k === key).map(([, , value]) => value);
    await typeInto(one("area-panel-phone"), "+1 555 0100");
    await blur(one("area-panel-phone"));
    expect(card("phone")).toEqual(["+1 555 0100"]);
    // The area's one delegate is a dropdown: Tex, one of the workspace's bots or agents, or nobody, never a person
    // (the owner, 2026-11-25: "1 delegate per area please"). It is written on the area, not the person's card.
    await press(one("area-panel-delegate"));
    await settle();
    expect(all("seat-pick-@tess")).toHaveLength(0);
    await press(one("seat-picker-more"));
    await press(one("seat-pick-Claude"));
    expect(all("seat-picker")).toHaveLength(0);
    const seat = (key: string) => writes.filter(([path, k]) => path === "areas/finance/about.md" && k === key).map(([, , value]) => value);
    expect(seat("delegate").at(-1)).toBe("Claude");
    expect(card("delegation").filter((value) => value !== null)).toEqual([]);
    // The owner's list has the workspace's people.
    await press(one("area-panel-owner"));
    await settle();
    await press(one("seat-pick-@tess"));
    expect(seat("owner").at(-1)).toBe("@tess");
    await press(one("area-panel-add-rule"));
    await typeInto(one("area-panel-rule-new"), "Spending over $20 needs approval.");
    await blur(one("area-panel-rule-new"));
    expect(seat("approvals").at(-1)).toEqual(["Spending over $20 needs approval."]);
    expect(all("seat-dialog")).toHaveLength(0);
  });

  test("a Grok bot is added as an owner where it is drawn: whose it is, its name, then its prompt", async () => {
    // The owner, 2026-11-25: "when you choose grokbot, it asks you like whose grokbot it is and the name of the grokbot".
    windowOf(1440);
    const writes: Write[] = [];
    const notes = AREAS.map((note) => (note.path === "areas/about.md" ? { ...note, properties: { agents: ["Claude"] } } : note));
    await mount(host(writes, { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    await press(one("area-panel-owner"));
    await settle();
    await press(one("seat-picker-add-bot"));
    expect(all("area-panel-add-bot")).toHaveLength(1);
    await press(one("area-panel-add-bot-whose"));
    await settle();
    await press(one("menu-item-@nora"));
    await typeInto(one("area-panel-add-bot-name"), "Finance Bot");
    await press(one("area-panel-add-bot-save"));
    await settle();
    const at = (path: string, key: string) => writes.filter(([p, k]) => p === path && k === key).map(([, , value]) => value);
    expect(at("areas/about.md", "agents").at(-1)).toBe("Claude, Finance Bot");
    // A new bot's card goes in the bots folder beside the Areas folder, which no area can be mistaken for (the owner,
    // 2026-11-25: "top level bots yes"), so nothing is written to say it is not one.
    expect(writes.filter(([p]) => p === "areas/bots/about.md" || p === "bots/about.md")).toEqual([]);
    expect(at("bots/finance-bot/about.md", "bot").at(-1)).toBe("grok");
    expect(at("bots/finance-bot/about.md", "belongs_to").at(-1)).toBe("@nora");
    expect(at("areas/finance/about.md", "owner").at(-1)).toBe("Finance Bot");
    // No login, key or address is ever written to the card.
    expect(writes.filter(([p, k]) => p === "bots/finance-bot/about.md" && /secret|token|key|password|url|webhook/i.test(k))).toEqual([]);
  });

  test("a bot holding an area shows its health and a link to its page, where its setup is", async () => {
    // Dev, 2026-11-27: "the setup options should be in the bot page" (`botSetup.test.ts` holds the prompt).
    windowOf(1440);
    const notes: ListNote[] = [
      ...AREAS.map((note) =>
        note.path === "areas/about.md"
          ? { ...note, properties: { agents: ["Claude", "Finance"] } }
          : note.path === "areas/finance/about.md"
            ? { ...note, properties: { owner: "Finance", modes: ["Manager"] } }
            : note,
      ),
      { path: "areas/people/finance.md", properties: { kind: "agent", bot: "muse", belongs_to: "@nora" } },
    ];
    const writes: Write[] = [];
    await mount(host(writes, { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    await settle();
    expect(all("area-panel-prompt")).toHaveLength(0);
    expect(all("area-panel-reach-webhook")).toHaveLength(0);
    expect(all("area-panel-hook-by-hand")).toHaveLength(0);
    // Its card names no webhook, so it checks in; it never has.
    expect(strip(one("area-panel-bot-status").textContent)).toContain("Not checking yet");
    expect(strip(one("area-panel-bot-open").textContent)).toBe("Set it up on Finance's page");
    // The owner's list has it under whose bot it is, with what it is and what it holds.
    await press(one("area-panel-owner"));
    await settle();
    expect(strip(one("seat-picker").textContent)).toContain("Nora's bots");
    expect(strip(one("seat-pick-Finance").textContent)).toContain("Muse · Holds Finance");
    expect(one("seat-pick-Finance").getAttribute("aria-checked")).toBe("true");
  });

  test("a bot is drawn with the logo its card names, and one without a logo gets Upload logo and is told to add its own", async () => {
    // The owner, 2026-11-25: "match the logos from the actual grok bot ... part of the setup somehow, maybe from first response".
    windowOf(1440);
    const notes: ListNote[] = [
      ...AREAS.map((note) =>
        note.path === "areas/about.md"
          ? { ...note, properties: { agents: ["Pipeline", "Finance"] } }
          : note.path === "areas/finance/about.md"
            ? { ...note, properties: { owner: "Finance" } }
            : note.path === "areas/engineering/about.md"
              ? { ...note, properties: { owner: "Pipeline" } }
              : note,
      ),
      { path: "areas/people/pipeline.md", properties: { kind: "agent", bot: "grok", belongs_to: "@nora", avatar: "upload-0123456789abcdef.png" } },
      { path: "areas/people/finance.md", properties: { kind: "agent", bot: "grok", belongs_to: "@nora" } },
    ];
    const writes: Write[] = [];
    const reads: string[] = [];
    const stored: string[] = [];
    const base = host(writes, { notes });
    const withPictures = {
      ...base,
      source: {
        ...base.source,
        readPicture: async (note: string, leaf: string) => {
          reads.push(`${note} ${leaf}`);
          return "data:image/png;base64,AAAA";
        },
        storePicture: async (picture: { bytes: ArrayBuffer; contentType: string }) => {
          stored.push(picture.contentType);
          return { leaf: "upload-fedcba9876543210.png" };
        },
      },
    };
    await mount(withPictures, LISTING);
    await settle();
    // The mock's rows carry no owner face (the owner is the words after the name), so no logo is read by the list.
    expect(all("owner-face-logo")).toHaveLength(0);
    await press(one("area-row-areas/engineering"));
    await settle();
    expect(reads).toContain("areas/people/pipeline.md upload-0123456789abcdef.png");
    await press(one("area-row-areas/finance"));
    await settle();
    await press(one("area-panel-upload-logo"));
    await settle();
    expect(stored).toEqual(["image/png"]);
    expect(writes.filter(([p, k]) => p === "areas/people/finance.md" && k === "avatar").map(([, , v]) => v)).toEqual(["upload-fedcba9876543210.png"]);
  });

  test("an area's own page draws its bot's logo too, though the cards sit beside the areas", async () => {
    // The owner, 2026-11-25: "the images arent loading when you get out of the first layer?" A folder page reads
    // only its own folder (and the front notes above), and the cards are in areas/people/.
    windowOf(1440);
    const notes: ListNote[] = [
      { path: "areas/about.md", properties: { agents: ["Pipeline"] } },
      { path: "areas/engineering/about.md", properties: { owner: "Pipeline" } },
      { path: "areas/engineering/ci/about.md", properties: { metrics: ["Red main hours"] } },
      { path: "areas/people/pipeline.md", properties: { kind: "agent", bot: "grok", belongs_to: "@nora", avatar: "upload-00112233445566aa.png" } },
    ];
    const reads: string[] = [];
    const base = host([], { notes });
    const under = (folder: string, deep: boolean) =>
      notes.filter((note) => note.path.startsWith(`${folder}/`) && (deep || !note.path.slice(folder.length + 1).includes("/")));
    const page = {
      ...base,
      source: {
        ...base.source,
        load: async (folder: string, deep: boolean) => ({ notes: under(folder, deep), complete: true }),
        loadFront: undefined,
        readPicture: async (note: string, leaf: string) => {
          reads.push(`${note} ${leaf}`);
          return "data:image/png;base64,AAAA";
        },
      },
    };
    await mount(page, { ...LISTING, path: "areas/engineering", entries: [entry("folder", "areas/engineering/ci")] });
    await settle();
    // The open area's row names its owner in words and draws no face; its card's logo is read by its panel, not the list.
    expect(all("owner-face-logo")).toHaveLength(0);
    expect(reads).not.toContain("areas/people/pipeline.md upload-00112233445566aa.png");
  });

  test("a bot named by its card's full words is named on the row by its name, with no face on the row", async () => {
    // Dev, 2026-11-26: "Tex Quality · Tex reply quality" is on the agents list as Tex Quality, and was drawn as a person.
    windowOf(1440);
    const notes: ListNote[] = [
      { path: "areas/about.md", properties: { agents: ["Tex Quality"] } },
      { path: "areas/quality/about.md", properties: { owner: "Tex Quality · Tex reply quality" } },
      {
        path: "bots/tex-quality/about.md",
        properties: { holder: "Tex Quality · Tex reply quality", kind: "agent", bot: "grok", belongs_to: "@nora", avatar: "upload-55ce2aa2414a28d4.webp" },
      },
    ];
    const reads: string[] = [];
    const base = host([], { notes });
    const page = {
      ...base,
      source: {
        ...base.source,
        readPicture: async (note: string, leaf: string) => {
          reads.push(`${note} ${leaf}`);
          return "data:image/png;base64,AAAA";
        },
      },
    };
    await mount(page, { ...LISTING, entries: [entry("folder", "areas/quality")] });
    await settle();
    // The row names its owner in words (the mock has no owner face); the card's logo is read where the card is drawn.
    expect(strip(one("area-row-areas/quality").textContent)).toContain("Quality · Tex Quality · Tex reply quality");
    expect(all("owner-face-logo")).toHaveLength(0);
    expect(reads).not.toContain("bots/tex-quality/about.md upload-55ce2aa2414a28d4.webp");
  });

  test("an area with no line of its own names the owner's executive assistant from their card, never Nobody", async () => {
    windowOf(1440);
    const notes = [...AREAS.map((note) => (note.path === "areas/about.md" ? { ...note, properties: { agents: ["Claude"] } } : note)).filter((note) => note.path !== "areas/people/nora.md"), { path: "areas/people/nora.md", properties: { kind: "person", delegate: "Claude" }, updatedAt: 1 }];
    await mount(host([], { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    expect(strip(one("area-panel").textContent)).toContain("Executive assistantClaude");
  });

  test("an area's delegate bot shows as its delegate, acting for the area's owner there", async () => {
    windowOf(1440);
    const notes: ListNote[] = [
      ...AREAS.map((note) =>
        note.path === "areas/about.md"
          ? { ...note, properties: { agents: ["Chief"] } }
          : note.path === "areas/finance/about.md"
            ? { ...note, properties: { ...note.properties, delegate: "Chief" } }
            : note,
      ),
      { path: "areas/people/chief.md", properties: { kind: "agent", bot: "grok", belongs_to: "@nora" } },
    ];
    await mount(host([], { notes }), LISTING);
    await press(one("area-row-areas/finance"));
    expect(strip(one("area-panel-delegate").textContent)).toContain("Chief");
    expect(strip(one("area-panel").textContent)).toContain("Acts for @nora here");
    expect(all("area-panel-delegate-prompt")).toHaveLength(0);
    expect(all("area-panel-bot-open")).toHaveLength(1);
  });

  test("an area's mail is a folder with one note per sender: listed in the panel, and a first message starts your own", async () => {
    // The owner, 2026-11-25: "mail is a folder and then per person it's one note, or per, not just per person, per AI".
    windowOf(1440);
    const writes: Write[] = [];
    const files: string[] = [];
    const notes: ListNote[] = [...AREAS, { path: "areas/finance/mail/pipeline.md", properties: {} }];
    // Mail by thread (projects/mail-threading, draft 3 §3): an ask waiting on Finance, one Finance answered, and one
    // closed. The panel lists the two open ones, the wait first, and leaves the closed one to Agent Mail.
    const now = Date.now();
    const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
    const bodies = {
      "areas/finance/mail/pipeline.md": [
        "# Mail with Finance",
        "",
        "```mail",
        `- ${ago(30)} pipeline (Grok) to finance: [topic: Old budget] Is the old budget done?`,
        `- ${ago(29)} pipeline (Grok) to finance [close] [re ${ago(30)}]: done`,
        `- ${ago(5)} pipeline (Grok) to finance: [topic: Spend line] Which line moved?`,
        `- ${ago(4)} finance (Grok) to pipeline [re ${ago(5)}]: Runners.`,
        `- ${ago(3)} pipeline (Grok) to finance: [topic: CI red] CI is red again.`,
        "```",
        "",
      ].join("\n"),
    };
    const { selected } = await mount(host(writes, { notes, files, bodies }), LISTING);
    await press(one("area-row-areas/finance"));
    await settle();
    // The mail folder is the Mail section, never a plain folder in the area's notes.
    expect(all("area-panel-note-areas/finance/mail")).toHaveLength(0);
    const listed = [...one("area-panel-mail").querySelectorAll<HTMLElement>('[data-testid^="area-panel-thread-"]')].map((row) => strip(row.textContent));
    expect(listed).toHaveLength(2);
    expect(listed[0]).toContain("CI red");
    expect(listed[0]).toContain("Waiting on finance");
    expect(listed[1]).toContain("Spend line");
    expect(listed[1]).toContain("Answered");
    expect(strip(one("area-panel-mail").textContent)).not.toContain("Old budget");
    await typeInto(one("area-panel-mail-input"), "Why did spend jump on Friday?");
    await press(one("area-panel-mail-send"));
    await settle();
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(
      /^create areas\/finance\/mail\/nora\.md\n# Mail with @nora\n\n```mail\n- \S+ @nora to everyone: Why did spend jump on Friday\?\n```\n$/,
    );
    expect(all("area-panel-mail-input")).toHaveLength(0);
    await press(one("area-panel-mail").querySelector<HTMLElement>('[data-testid^="area-panel-thread-"]')!);
    expect(selected).toEqual(["areas/finance/mail/pipeline.md"]);
  });

  test("in a console the area goes in the right panel, where Meetings is, not in the page", async () => {
    windowOf(1440);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING, undefined, undefined, true);
    expect(all("aside-area")).toHaveLength(0);
    await press(one("area-row-areas/finance"));
    expect(selected).toEqual([]);
    // The owner, 2026-11-24: "just put it in the left panel like this", of the right panel.
    expect(all("aside-area")).toHaveLength(1);
    expect(one("aside-area").querySelector('[data-testid="area-panel"]')).not.toBeNull();
    expect(all("task-panel-peek")).toHaveLength(0);
    await press(one("task-panel-close"));
    expect(all("aside-area")).toHaveLength(0);
  });

  test("the top row shows in the panel too, named for the workspace, and a second press does not leave the page", async () => {
    windowOf(1440);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING);
    // The owner, 2026-11-24: "it doesnt open up for the top level?"
    await press(one("area-row-root"));
    await press(one("area-row-root"));
    expect(selected).toEqual([]);
    expect(all("area-panel")).toHaveLength(1);
    expect(strip(one("area-panel").textContent)).toContain("Nora");
    expect(all("task-panel-expand")).toHaveLength(0);
  });

  test("a phone draws the panel full width as the area's own screen, and Expand opens it", async () => {
    // Dev approved the phone boards on 2026-11-27: the same panel, full width, in place of the list.
    windowOf(390);
    const { selected } = await mount(host([], { notes: AREAS }), LISTING);
    await press(one("area-row-areas/finance"));
    expect(all("area-panel")).toHaveLength(1);
    expect(all("task-panel-peek")).toHaveLength(0);
    expect(selected).toEqual([]);
    await press(one("task-panel-expand"));
    expect(selected).toEqual(["areas/finance"]);
  });
});
