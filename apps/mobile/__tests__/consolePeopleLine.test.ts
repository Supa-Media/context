/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, it, jest } from "@jest/globals";
/**
 * "Tex: production or staging" in the People panel (Sayo, 2026-12-01): a person's 1:1 with Tex and their group
 * chats, each with where it is now and the button that moves it, through Tex's own door (`lineRoutes.ts`). Fixtures
 * are fake: every name and number is invented, in the 555-01XX range.
 */
import { acts } from "../features/admin/console/pages/people/acts";
import { props } from "../features/admin/console/pages/people/render";
import type { ConsolePeople, LineMove, LineState, PeopleData, PeopleMutations, Person, PersonTexGroups } from "../features/admin/console/pages/people/model";

const mockToasts: string[] = [];
jest.mock("../features/admin/console/state", () => {
  const actual = jest.requireActual<Record<string, unknown>>("../features/admin/console/state");
  return { ...actual, toast: (text: string) => mockToasts.push(text), render: () => undefined };
});

const PHONE = "+15550100142";
const KEY = "b".repeat(64);
const maya = { userId: "u_maya", name: "Maya Lindqvist", handle: "maya", emails: ["maya@example.com"], phone: PHONE, textingPhones: [], joinedAt: Date.UTC(2026, 7, 2), archived: false, lastSeenAt: null, from: "direct", invitedBy: null, workspaces: [], clients: [], aiUsd: 0, aiByFeature: [] } as unknown as Person;
const people = { accounts: [maya], waitlist: [], invites: [], invitesOff: false, truncated: false } as unknown as ConsolePeople;
const groups = { groups: [{ groupKey: KEY, name: "Pupusa Patrol", lastSeenAt: 1 }], truncated: false } as PersonTexGroups;
const moves: LineMove[] = [];
let answer: Awaited<ReturnType<PeopleMutations["lineSwitch"]>> = { ok: true, to: "staging", was: "production", told: true };
const m = { lineSwitch: async (move: LineMove) => (moves.push(move), answer) } as unknown as PeopleMutations;
const data = (line?: LineState, g: PersonTexGroups | undefined = groups): PeopleData => ({ people, mailOpen: new Set(), tex: undefined, line, groups: g, acct: null, m });
const panel = (line?: LineState, g?: PersonTexGroups) => props(data(line, g), "u_maya") ?? "";
const button = (dataset: Record<string, string>) => ({ dataset }) as unknown as HTMLElement;

afterEach(() => {
  moves.length = 0;
  mockToasts.length = 0;
  answer = { ok: true, to: "staging", was: "production", told: true };
});

describe("the panel's line block", () => {
  it("shows the 1:1 and each group where Tex has them, with the button that moves each the other way", () => {
    const html = panel({ ok: true, routes: [{ kind: "group", groupKey: KEY, to: "staging", by: "@nora", at: 1 }] });
    expect(html).toContain("Tex: production or staging");
    expect(html).toMatch(/Their 1:1 with Tex<\/span><span class="stw"><span class="w">production<\/span><\/span><button class="ghost" data-act="line" data-phone="\+15550100142" data-to="staging">Move to staging/);
    expect(html).toMatch(/Pupusa Patrol<\/span><span class="stw warn"><svg class="mk mk-underline"[\s\S]*?<\/svg><span class="w">staging<\/span><\/span><button class="ghost" data-act="line" data-key="b{64}" data-to="production">Back to production/);
  });

  it("says why when Tex can't be asked, and waits while it's asked", () => {
    expect(panel(undefined)).toContain("Asking Tex…");
    expect(panel({ ok: false, error: "There's no route table here: switching is production Tex's." })).toContain("switching is production Tex&#39;s");
    expect(panel({ ok: true, routes: [] }, { groups: [], truncated: false })).toContain("No group chats with Tex.");
  });
});

describe("the line act", () => {
  it("moves the 1:1 by phone and a group by key, and says what Tex said", async () => {
    await acts.line!(button({ phone: PHONE, to: "staging" }), data({ ok: true, routes: [] }));
    answer = { ok: false, error: "Someone in that chat isn't staff or an opted-in tester." };
    await acts.line!(button({ key: KEY, to: "staging" }), data({ ok: true, routes: [] }));
    expect(moves).toEqual([{ to: "staging", phone: PHONE }, { to: "staging", groupKey: KEY }]);
    expect(mockToasts).toEqual(["Moved to staging, and the chat was told", "Someone in that chat isn't staff or an opted-in tester."]);
  });
});
