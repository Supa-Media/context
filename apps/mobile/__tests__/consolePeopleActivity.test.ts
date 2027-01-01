import { hash } from "../features/admin/console/marks";
import { beforeEach, describe, expect, it } from "@jest/globals";
/**
 * Who uses Context the most, on the console's People page: the Most active sort, the Days / Texts / Notes columns
 * and the side panel's "Last 30 days". Fixtures are fake: every name and address here is invented.
 *
 * Sabotage record (temporary local edits, reverted, 2026-11-28):
 *   sorting Most active by joined date            "Most active puts the busiest first" fails
 *   showing 0 for a count that could not be read  "a count nobody could read is a dash" fails
 */
import { render, props } from "../features/admin/console/pages/people/render";
import { activityScore, rowsOf, visibleRows, type Activity, type ConsolePeople, type PeopleData, type Person } from "../features/admin/console/pages/people/model";
import { S } from "../features/admin/console/state";

const day = 86_400_000;
const quiet: Activity = { activeDays: 0, texts: 0, calls: 0, created: { app: 0, ai: 0 }, edited: { app: 0, ai: 0 }, read: { app: 0, ai: 0 }, tokensIn: 0, tokensOut: 0, daily: Array(30).fill(0) };

function person(id: string, name: string, joinedAt: number, activity: Activity | null | undefined): Person {
  return {
    userId: id as Person["userId"],
    name,
    handle: id,
    emails: [`${id}@example.com`],
    phone: null,
    textingPhones: [],
    joinedAt,
    archived: false,
    test: false,
    lastSeenAt: null,
    from: "direct",
    invitedBy: null,
    workspaces: [],
    clients: [],
    aiUsd: 0,
    aiByFeature: [],
    activity,
  };
}

const busy: Activity = { activeDays: 21, texts: 140, calls: 900, created: { app: 9, ai: 3 }, edited: { app: 30, ai: 4 }, read: { app: 60, ai: 210 }, tokensIn: 12_400, tokensOut: 3_100_000, daily: [...Array(29).fill(0), 7] };
const some: Activity = { activeDays: 4, texts: 3, calls: 0, created: { app: 1, ai: 0 }, edited: { app: 0, ai: 0 }, read: { app: 0, ai: 0 }, tokensIn: 0, tokensOut: 0, daily: Array(30).fill(0) };

function data(accounts: Person[]): PeopleData {
  const people = { accounts, waitlist: [], invites: [], invitesOff: false, truncated: false } as unknown as ConsolePeople;
  return { people, mailOpen: new Set(), tex: { state: "unlimited" }, acct: null, m: {} } as unknown as PeopleData;
}

beforeEach(() => {
  S.p = "people";
  S.f = { aud: "all", ans: "0", told: "all", ps: "all", cf: "all", by: "new", sort: "lastup" };
  S.q = "";
  S.x = null;
  S.sel = new Set();
  S.confirm = null;
});

describe("Most active", () => {
  it("puts the busiest first, then the quiet, then those not read yet, and Newest first keeps the list's order", () => {
    const accounts = [person("new", "Newest", 30 * day, quiet), person("mid", "Middle", 20 * day, some), person("top", "Top", 10 * day, busy), person("unk", "Unread", 5 * day, undefined)];
    const rows = rowsOf(data(accounts).people!);
    expect(visibleRows(rows, { ...S.f, by: "active" }, "").map((r) => r.id)).toEqual(["top", "mid", "new", "unk"]);
    expect(visibleRows(rows, S.f, "").map((r) => r.id)).toEqual(["new", "mid", "top", "unk"]);
    expect(activityScore({ ...some, activeDays: 5, texts: 0 })).toBeGreaterThan(activityScore({ ...some, texts: 10_000 }));
  });

  it("draws the sort, and the counts for the last 30 days with their own notes apart from AI's, grey at zero", () => {
    const html = render(data([person("top", "Top", 0, busy), person("new", "Newest", 0, quiet)]));
    expect(html).toContain('data-act="by"');
    expect(html).toContain(">Most active</option>");
    expect(html).toMatch(/title="Days they used Context in the last 30">Days<div class="sub"[^>]*>30 days<\/div><\/th>/);
    expect(html).toContain('<td class="r hp hw">21</td><td class="r hp hw">140</td><td class="r hp hw">9<div class="sub">3 by AI</div></td>');
    expect(html).toContain('<td class="r hp hw"><span class="sub">0</span></td>');
  });

  it("keeps notes AI made for a person apart from their own", () => {
    const notes = (app: number, ai: number) => render(data([person("a", "Ada", 0, { ...some, created: { app, ai } })]));
    expect(notes(0, 1064)).toContain('<td class="r hp hw"><span class="sub">0</span><div class="sub">1,064 by AI</div></td>');
    expect(notes(5, 0)).toContain('<td class="r hp hw">5</td>');
    expect(notes(0, 64)).not.toContain('<td class="r hp hw">64</td>');
  });

  it("a count nobody could read is a dash, never a zero", () => {
    const html = render(data([person("a", "Ada", 0, undefined), person("b", "Bo", 0, null), person("c", "Cy", 0, { ...some, created: null, edited: null, read: null, tokensIn: null, tokensOut: null })]));
    expect(html).toContain(`<td class="r hp hw"><span class="sub">—</span></td>`.repeat(3));
    expect(html).toContain('<td class="r hp hw">4</td><td class="r hp hw">3</td><td class="r hp hw"><span class="sub">—</span></td>');
  });
});

describe("the side panel's Last 30 days", () => {
  const panel = (a: Activity | null | undefined) => props(data([person("p", "Pat", 0, a)]), "p")!;
  it("says what they did, with one bar a day", () => {
    const html = panel(busy);
    expect(html).toContain('<span class="k">Active days</span><span class="v">21 of 30</span>');
    expect(html).toContain('<span class="k">Texts to Tex</span><span class="v">140</span>');
    expect(html).toContain('<span class="k">AI client calls</span><span class="v">900</span>');
    expect(html).toContain('<span class="k">MCP tokens</span><span class="v">12K in · 3.1M out</span>');
    expect(html).toContain('<span class="k">Notes created</span><span class="v r">9</span><span class="v r">3</span>');
    expect(html).toContain('<span class="k">Notes read</span><span class="v r">60</span><span class="v r">210</span>');
    expect(html.match(/<svg class="spk"[\s\S]*?<\/svg>/)![0].match(/<rect /g)).toHaveLength(2);
  });
  it("is honest while loading, after a failure and for someone quiet", () => {
    expect(panel({ ...busy, created: null, edited: null, read: null, tokensIn: null, tokensOut: null })).toContain('<span class="k">Notes created</span><span class="v r">—</span><span class="v r">—</span>');
    expect(panel(undefined)).toContain(`Last 30 days</div>${hash()}`);
    expect(panel(null)).toContain("Could not be read");
    expect(panel(quiet)).toContain("Nothing in the last 30 days");
  });
});
