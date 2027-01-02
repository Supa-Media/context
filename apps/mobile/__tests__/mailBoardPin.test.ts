/**
 * THE WORKSPACE BOARD IS PINNED ABOVE AGENT MAIL'S LIST (agent mail v2, change 10, approved by the owner, 2026-12-05).
 *
 * `board.md` is a note like any other; the page names it "Board", pins it above All and the Mail tab's All view, and
 * its header says who reads it and how long posts stay in place of who is in it.
 *
 * Sabotage: drop `pinnedGroup` from `groupsFor` → "the board is pinned above the Mail tab's list" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { BOARD_AUDIENCE, conversationsOf, groupsFor, type MailNoteRow } from "../../../packages/mail/screens/page/model";
import { allGroups } from "../../../packages/mail/screens/page/inboxList";

const row = (path: string, at: string, from = "@nora"): MailNoteRow => ({ path, count: 1, joined: [from], last: { at, from, to: "everyone", used: null, text: "hi" } });
const rows = [row("areas/finance/mail/nora.md", "2026-12-06T12:00:00.000Z"), row("board.md", "2026-12-01T12:00:00.000Z", "ops-bot"), row("projects/plan.md", "2026-12-05T12:00:00.000Z")];

describe("the board", () => {
  const conversations = conversationsOf(rows, "areas", "@nora");
  const board = conversations.find((each) => each.path === "board.md")!;

  test("is named Board, pinned, and owes nobody an answer", () => {
    expect(board.title).toBe("Board");
    expect(board.pinned).toBe(true);
    expect(board.waitingOn).toBeNull();
    expect(board.other).toBe("everyone in this workspace");
    expect(BOARD_AUDIENCE).toBe("Members and bots · posts kept 30 days");
    expect(conversations.filter((each) => each.pinned === true)).toHaveLength(1);
  });

  test("the board is pinned above the Mail tab's list, however old its newest post", () => {
    const groups = groupsFor("all", conversations);
    expect(groups.map((group) => [group.key, group.title])).toEqual([["pinned", "Pinned"], ["all", "Recent"]]);
    expect(groups[0]!.conversations.map((each) => each.path)).toEqual(["board.md"]);
    expect(groups[1]!.conversations.map((each) => each.path)).toEqual(["areas/finance/mail/nora.md", "projects/plan.md"]);
  });

  test("and above Today and Earlier on All", () => {
    const groups = allGroups(conversations, [], Date.parse("2026-12-06T15:00:00.000Z"));
    expect(groups.map((group) => group.title)).toEqual(["Pinned", "Today", "Earlier"]);
    expect(groups[0]!.entries.map((entry) => entry.key)).toEqual(["board.md"]);
  });

  test("with no board, nothing is pinned and the list reads as before", () => {
    const groups = groupsFor("all", conversationsOf(rows.filter((each) => each.path !== "board.md"), "areas", "@nora"));
    expect(groups.map((group) => [group.key, group.title])).toEqual([["all", ""]]);
  });
});
