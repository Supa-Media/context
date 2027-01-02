/**
 * Agent Mail draws its newest rows first and more as the list is scrolled (`packages/mail/screens/page/listWindow.ts`; Dev, 2026-12-01:
 * the mail page loads "super slow", "we're trying to load every single mail or conversation there").
 *
 * SABOTAGE: make `firstEntries` return `groups` whole → "only the first rows are drawn" fails.
 */

import { describe, expect, test } from "@jest/globals";
import { MAIL_ROWS, firstEntries, nearEnd } from "../../../packages/mail/screens/page/listWindow";
import { fromMailGroups } from "../../../packages/mail/screens/page/inboxList";
import type { Conversation, MailGroup } from "../../../packages/mail/screens/page/model";

const chat = (n: number) => ({ path: `areas/a/mail/s${n}.md` }) as unknown as Conversation;
const group = (key: string, from: number, count: number): MailGroup => ({ key, title: key, conversations: Array.from({ length: count }, (_, i) => chat(from + i)) });

describe("Agent Mail's list window", () => {
  test("only the first rows are drawn, in order across groups, and the rest are counted", () => {
    const groups = [group("a", 0, 30), group("b", 30, 30), group("c", 60, 5)];
    const { groups: drawn, hidden } = firstEntries(fromMailGroups(groups), MAIL_ROWS);
    expect(drawn.map((each) => [each.key, each.entries.length])).toEqual([["a", 30], ["b", MAIL_ROWS - 30]]);
    expect(hidden).toBe(65 - MAIL_ROWS);
    expect(drawn[0]!.entries).toHaveLength(30);
  });

  test("a list shorter than the window is drawn whole", () => {
    const groups = fromMailGroups([group("a", 0, 3)]);
    expect(firstEntries(groups, MAIL_ROWS)).toEqual({ groups, hidden: 0 });
  });

  test("the end is near when the bottom of the view comes within the slack", () => {
    expect(nearEnd({ contentOffset: { y: 0 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 800 } })).toBe(false);
    expect(nearEnd({ contentOffset: { y: 3700 }, contentSize: { height: 5000 }, layoutMeasurement: { height: 800 } })).toBe(true);
  });
});
