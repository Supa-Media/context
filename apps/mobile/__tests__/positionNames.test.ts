/**
 * AGENT MAIL NAMES SEATS BY TITLE AND HOLDER, NEVER BY ID.
 *
 * Dev2, 2026-12-17, over a screenshot of "Pos 1 Pos 20" and "Waiting on Role:pos 20": "are you going to fix 'pos 1'
 * 'pos 20' and all that stuff?". Mail between seats is addressed by permanent ID (`role:pos-20`,
 * `inbox/mail/direct/pos-1--pos-20.md`); every label the page draws turns that into the seat's title from its position
 * note, with its holder beside it, and before the chart is read into "Position 20", never the id.
 *
 * Sabotage, each confirmed to fail a case here:
 *  - drop the `positionWords` check from `nameOf` and "a seat reads as its title and holder" fails;
 *  - drop the `--` pair split and "a direct conversation's title is its two seats" fails;
 *  - drop the holder from `positionLabel` and "a held seat names its holder" fails.
 */

import { afterEach, describe, expect, test } from "@jest/globals";
import { conversationsOf, nameOf, waitingOnOf } from "../features/console/mailPage/model";
import { stateWords } from "../features/console/mailPage/threads";
import { owedStatus, owedTitle, owedWhere, type OwedItem } from "../features/console/mailPage/owedInbox";
import { positionIdOf, positionLabels, positionWords, setPositionNames } from "../features/console/mailPage/positionNames";
import type { Position } from "../features/console/settings/organization/projectAuthority";

const CHART: Position[] = [
  { id: "pos-1", title: "Chief executive", parent: null, actor: "acct_1", kind: "human", areas: [] },
  { id: "pos-20", title: "Product lead", parent: "pos-1", actor: "steve-jobs", kind: "bot", areas: [] },
  { id: "pos-3", title: "Designer", parent: "pos-1", actor: null, kind: "bot", areas: [] },
  { id: "pos-4", parent: "pos-1", actor: "grok-bot", kind: "bot", areas: [] },
];
const PEOPLE = new Map([["acct_1", "@seyi"]]);
const load = () => setPositionNames(positionLabels(CHART, PEOPLE, nameOf));

afterEach(() => setPositionNames(new Map()));

describe("a seat's words", () => {
  test("only pos-N names are seats", () => {
    expect(positionIdOf("role:pos-20")).toBe("pos-20");
    expect(positionIdOf("pos-3")).toBe("pos-3");
    expect(positionIdOf("pos-0")).toBeNull();
    expect(positionIdOf("grok-bot")).toBeNull();
    expect(positionWords("grok-bot")).toBeNull();
  });

  test("a held seat names its holder unless the title says it; a vacant one its title; an untitled one its holder", () => {
    load();
    expect(positionWords("role:pos-20")).toBe("Product lead (Steve Jobs)");
    expect(positionWords("pos-1")).toBe("Chief executive (@seyi)");
    expect(positionWords("pos-3")).toBe("Designer");
    expect(positionWords("pos-4")).toBe("Grok Bot");
    setPositionNames(positionLabels([{ id: "pos-5", title: "Finance lead", parent: null, actor: "finance", kind: "bot", areas: [] }], PEOPLE, nameOf));
    expect(positionWords("pos-5")).toBe("Finance lead");
  });

  test("before the chart is read, or for a seat it no longer has, a seat is 'Position N', never its id", () => {
    expect(nameOf("role:pos-20")).toBe("Position 20");
    load();
    expect(nameOf("role:pos-99")).toBe("Position 99");
  });
});

describe("Agent Mail's labels", () => {
  test("a seat reads as its title and holder", () => {
    load();
    expect(nameOf("role:pos-20")).toBe("Product lead (Steve Jobs)");
    expect(waitingOnOf({ at: "x", from: "seyi", to: "role:pos-20" }, { kind: "note" }, "x", "@seyi")).toBe("Product lead (Steve Jobs)");
    expect(stateWords({ state: "waiting", waitingOn: "role:pos-20", since: "2026-12-17T05:00:00.000Z" } as never, nameOf, Date.parse("2026-12-17T05:16:00.000Z")).words).toBe(
      "Waiting on Product lead (Steve Jobs) · 16 min",
    );
  });

  test("a direct conversation's title is its two seats", () => {
    load();
    const [conversation] = conversationsOf(
      [{ path: "inbox/mail/direct/pos-1--pos-20.md", count: 1, joined: ["seyi", "steve-jobs"], last: null, waiting: { at: "x", from: "seyi", to: "role:pos-20" } }],
      "areas",
      "@seyi",
    );
    expect(conversation!.title).toBe("Chief executive (@seyi) ↔ Product lead (Steve Jobs)");
    expect(conversation!.waitingOn).toBe("Product lead (Steve Jobs)");
    expect(nameOf("bot-bug-basher--bot-hermes")).toBe("Bug Basher ↔ Hermes");
  });

  test("a role by slug drops its prefix", () => {
    expect(nameOf("role:cto")).toBe("Cto");
  });
});

describe("the Owed tab", () => {
  const item = (over: Partial<OwedItem>): OwedItem => ({
    id: "ob-1",
    source: "mail",
    path: "inbox/mail/direct/pos-1--pos-20.md",
    thread: "t",
    position: { id: "pos-20", title: "Product lead" },
    owedBy: "steve-jobs",
    handledBy: null,
    via: "holder",
    power: null,
    openedAt: 0,
    dueAt: null,
    state: "waiting",
    blockedOn: null,
    blockedUntil: null,
    overdue: false,
    startedBy: null,
    mayClaim: false,
    ...over,
  });

  test("rows name seats by title, with the holder once the chart is read", () => {
    expect(owedWhere(item({}))).toBe("Product lead · Mail");
    load();
    expect(owedTitle(item({}))).toBe("Chief executive (@seyi) ↔ Product lead (Steve Jobs)");
    expect(owedWhere(item({}))).toBe("Product lead (Steve Jobs) · Mail");
    expect(owedStatus(item({ owedBy: "pos-3", position: null, source: "review" })).words).toBe("Waiting on Designer");
    expect(owedStatus(item({ state: "blocked", blockedOn: "role:pos-1" })).words).toBe("Blocked on Chief executive (@seyi)");
  });
});
