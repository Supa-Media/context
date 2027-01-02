import { afterAll, beforeEach, describe, expect, it } from "@jest/globals";
import { conversationShown, emptyFilterWords, isMine, lineShown } from "../../../packages/mail/screens/page/askFilters";
import { setPositionNames } from "../../../packages/mail/screens/page/positionNames";

// The chart: the reader @ada holds pos-1, Muse holds pos-2, pos-3 is vacant.
beforeEach(() =>
  setPositionNames(
    new Map([
      ["pos-1", "Company lead"],
      ["pos-2", "Operations lead (Muse)"],
    ]),
    {
      titles: new Map(),
      actors: new Map(),
      sides: new Map([
        ["pos-1", { title: "Company lead", holder: "@ada", actor: "@ada" }],
        ["pos-2", { title: "Operations lead", holder: "Muse", actor: "muse" }],
        ["pos-3", { title: "Designer", holder: null }],
      ]),
    },
  ),
);
afterAll(() => setPositionNames(new Map()));

const ME = "@ada";
const ask = (from: string, waitingOn: string | null, state: "waiting" | "answered" = "waiting") => ({ kind: "ask" as const, state, from, waitingOn });

describe("isMine", () => {
  it("is the reader by name and by every seat they hold now", () => {
    expect(isMine("@ada", ME)).toBe(true);
    expect(isMine("role:pos-1", ME)).toBe(true);
    expect(isMine("role:pos-2", ME)).toBe(false);
    expect(isMine("role:pos-3", ME)).toBe(false);
    expect(isMine(null, ME)).toBe(false);
  });
});

describe("lineShown in a position conversation", () => {
  const line = { from: "muse", at: "2026-12-22T15:00:00Z" };
  it("Needs action holds an ask that waits on a seat the reader holds", () => {
    expect(lineShown(line, ask("muse", "role:pos-1"), "action", ME, undefined)).toBe(true);
    expect(lineShown(line, ask("@ada", "role:pos-2"), "action", ME, undefined)).toBe(false);
  });
  it("Waiting on others holds the reader's own open asks, never an answered one", () => {
    expect(lineShown({ from: "@ada", at: line.at }, ask("@ada", "role:pos-2"), "others", ME, undefined)).toBe(true);
    expect(lineShown({ from: "@ada", at: line.at }, ask("@ada", "role:pos-2", "answered"), "others", ME, undefined)).toBe(false);
    expect(lineShown(line, ask("muse", "role:pos-1"), "others", ME, undefined)).toBe(false);
  });
  it("Unread holds lines from others after the reader's last look", () => {
    expect(lineShown(line, undefined, "unread", ME, "2026-12-22T14:00:00Z")).toBe(true);
    expect(lineShown(line, undefined, "unread", ME, "2026-12-22T16:00:00Z")).toBe(false);
    expect(lineShown({ from: "@ada", at: line.at }, undefined, "unread", ME, undefined)).toBe(false);
  });
  it("no filter shows everything", () => {
    expect(lineShown(line, undefined, null, ME, undefined)).toBe(true);
  });
});

describe("conversationShown in the inbox", () => {
  const waiting = (from: string, to: string) => ({ at: "2026-12-22T15:00:00Z", from, to });
  it("maps the three filters to unread, owed by the reader, and asked by the reader", () => {
    expect(conversationShown({ fresh: true, waiting: null, waitingOn: null }, "unread", ME)).toBe(true);
    expect(conversationShown({ fresh: false, waiting: waiting("muse", "role:pos-1"), waitingOn: "Company lead" }, "action", ME)).toBe(true);
    expect(conversationShown({ fresh: false, waiting: waiting("grok-bot", "@ada"), waitingOn: "You" }, "action", ME)).toBe(true);
    expect(conversationShown({ fresh: false, waiting: waiting("@ada", "role:pos-2"), waitingOn: "Operations lead (Muse)" }, "others", ME)).toBe(true);
    expect(conversationShown({ fresh: false, waiting: waiting("grok-bot", "pipeline"), waitingOn: "Pipeline" }, "others", ME)).toBe(false);
    expect(conversationShown({ fresh: false, waiting: null, waitingOn: null }, "action", ME)).toBe(false);
  });
  it("says why a filter is empty", () => {
    expect(emptyFilterWords("action")).toBe("Nothing here needs your answer.");
  });
});
