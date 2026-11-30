/**
 * @jest-environment jsdom
 */
import { afterEach, describe, expect, it, jest } from "@jest/globals";
/**
 * A person's "Check it's you" codes in the People panel (Dev, 2026-11-28): how many went out this
 * hour, and a Reset that gives the hour back. Fixtures are fake: every name and address is invented.
 */
import { acts } from "../features/admin/console/pages/people/acts";
import { props } from "../features/admin/console/pages/people/render";
import { codesJustReset, type CodeLimit, type ConsolePeople, type PeopleData, type PeopleMutations, type Person } from "../features/admin/console/pages/people/model";

const mockToasts: string[] = [];
jest.mock("../features/admin/console/state", () => {
  const actual = jest.requireActual<Record<string, unknown>>("../features/admin/console/state");
  return { ...actual, toast: (text: string) => mockToasts.push(text), render: () => undefined };
});

const maya = {
  userId: "u_maya",
  name: "Maya Lindqvist",
  handle: "maya",
  emails: ["maya@example.com"],
  phone: null,
  textingPhones: [],
  joinedAt: Date.UTC(2026, 7, 2),
  archived: false,
  lastSeenAt: null,
  from: "direct",
  invitedBy: null,
  workspaces: [],
  clients: [],
  aiUsd: 0,
  aiByFeature: [],
} as unknown as Person;

const people = { accounts: [maya], waitlist: [], invites: [], invitesOff: false, truncated: false } as unknown as ConsolePeople;
const resets: string[] = [];
let answer: "reset" | "nothing_sent" | "not_found" = "reset";
const m = {
  resetCodes: async ({ userId }: { userId: string }) => {
    resets.push(userId);
    return { status: answer };
  },
} as unknown as PeopleMutations;

const data = (codes?: CodeLimit): PeopleData => ({ people, mailOpen: new Set(), tex: undefined, acct: null, codes, m });
const panel = (codes?: CodeLimit) => props(data(codes), "u_maya") ?? "";
const el = (id: string) => ({ dataset: { id } }) as unknown as HTMLElement;

afterEach(() => {
  codesJustReset.clear();
  resets.length = 0;
  mockToasts.length = 0;
  answer = "reset";
});

describe("the panel's code block", () => {
  it("shows the count and when more can go out once the hour is used up, with Reset", () => {
    const at = new Date(2026, 10, 28, 13, 45).getTime();
    const html = panel({ sent: 5, limit: 5, resetsAt: at });
    expect(html).toContain("“Check it's you” codes");
    expect(html).toContain("5 of 5 sent this hour · more at 1:45 PM");
    expect(html).toContain('data-act="resetcodes" data-id="u_maya"');
  });

  it("shows the count alone below the limit, still with Reset", () => {
    const html = panel({ sent: 2, limit: 5, resetsAt: Date.now() + 60_000 });
    expect(html).toContain("2 of 5 sent this hour<");
    expect(html).toContain('data-act="resetcodes"');
  });

  it("has nothing to reset when none went out, or while it loads", () => {
    expect(panel({ sent: 0, limit: 5, resetsAt: null })).toContain("None sent this hour");
    expect(panel({ sent: 0, limit: 5, resetsAt: null })).not.toContain("resetcodes");
    expect(panel(undefined)).toContain("Loading");
    expect(panel(undefined)).not.toContain("resetcodes");
  });
});

describe("Reset", () => {
  it("resets that person's codes, and the panel says they can get a new one", async () => {
    await acts.resetcodes!(el("u_maya"), data({ sent: 5, limit: 5, resetsAt: Date.now() + 60_000 }));
    expect(resets).toEqual(["u_maya"]);
    expect(panel({ sent: 0, limit: 5, resetsAt: null })).toContain("Reset. They can get a new code now.");
    // Once a code goes out again, the count is what shows.
    expect(panel({ sent: 1, limit: 5, resetsAt: Date.now() + 60_000 })).toContain("1 of 5 sent this hour");
  });

  it("says so when the account is gone", async () => {
    answer = "not_found";
    await acts.resetcodes!(el("u_maya"), data({ sent: 5, limit: 5, resetsAt: Date.now() + 60_000 }));
    expect(mockToasts).toEqual(["That account no longer exists."]);
    expect(codesJustReset.has("u_maya")).toBe(false);
  });
});
