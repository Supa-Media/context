/**
 * The new Growth page's words and drawing (`growthView.ts`, SUPA-364), against the approved mockup and the design
 * lead's list: the headline week, four panels, the follow-up list, and every state. Everybody here is made up.
 */
import { describe, expect, it } from "@jest/globals";
import { bars } from "../features/admin/console/kit";
import { followUps, rangeWords, renderGrowth, type Account, type GrowthTotals, type GrowthView, type People } from "../features/admin/console/pages/growthView";

const NOW = Date.parse("2026-12-24T15:00:00Z");
const DAY = 86_400_000;
const on = (day: string, hour = 12) => Date.parse(`${day}T00:00:00Z`) + hour * 3_600_000;

const totals: GrowthTotals = {
  week: { from: "2026-12-17", to: "2026-12-23", people: 22, before: 12, firstDay: { from: "2026-12-16", to: "2026-12-22", count: 9, of: 21 }, firstDayBefore: { from: "2026-12-09", to: "2026-12-15", count: 6, of: 12 }, cameBack: { count: 9, of: 20 }, cameBackBefore: null },
  weeks: [3, 5, 4, 6, 3, 8, 11, 12].map((people, i) => ({ from: `2026-12-0${i + 1}`, to: "2026-12-20", people })),
  stay: [
    { from: "2026-12-14", to: "2026-12-20", people: 12, firstDay: { is: "count", count: 6 }, secondWeek: { is: "early" } },
    { from: "2026-11-23", to: "2026-11-29", people: 9, firstDay: { is: "gone" }, secondWeek: { is: "under" } },
  ],
  sources: { from: "2026-11-28", to: "2026-12-23", people: 45, tex: 31, direct: 7, unknown: 4, other: 2, invited: 1, found: 0 },
  cut: false,
};
const account = (id: string, joined: string, more: Partial<Account> = {}): Account => ({ id, name: id, handle: null, emails: [], phone: null, textingPhones: ["+15555550100"], joinedAt: on(joined), from: "direct", leftOut: false, ...more });
const people = (accounts: Account[], active: Record<string, number> = {}): People => ({ accounts, active: { from: "2026-11-25", wholeFrom: "2026-11-25", people: Object.entries(active).map(([userId, lastAt]) => ({ userId, lastAt })) } });
const view = (more: Partial<GrowthView> = {}): GrowthView => ({
  totals: { is: "here", value: totals },
  steps: { is: "here", value: [{ step: "signed-up", count: 81 }, { step: "texted-tex", count: 64 }, { step: "connected-a-client", count: 7 }, { step: "in-a-shared-workspace", count: 15 }] },
  people: { is: "here", value: people([]) },
  shown: 5,
  retry: () => undefined,
  showMore: () => undefined,
  ...more,
});
const text = (html: string) => html.replace(/<svg[\s\S]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
const draw = (more: Partial<GrowthView> = {}) => text(renderGrowth(view(more), NOW));

describe("the numbers", () => {
  it("says whether we grew, with the dates and the week before", () => {
    const page = draw();
    expect(page).toContain("New people 22 signed up Dec 17 to 23 · 12 the week before");
    expect(page).toContain("Active on their first day 43% 9 of the 21 new people from Dec 16 to 22 · 50% the week before");
    expect(page).toContain("Came back 9 of the 20 people active Dec 17 to 23 ");
  });

  it("an empty week says so, and its first day is no percentage", () => {
    const week = { ...totals.week, people: 0, firstDay: { ...totals.week.firstDay!, count: 0, of: 0 } };
    const page = draw({ totals: { is: "here", value: { ...totals, week } } });
    expect(page).toContain("New people 0 No sign-ups in these 7 days. 12 the week before");
    expect(page).toContain("Active on their first day — No sign-ups Dec 16 to 22.");
    expect(page).not.toContain("NaN");
  });

  it("the first day keeps its own week: a quiet one says so though the others have sign-ups, and the other way round", () => {
    const quiet = { ...totals.week, firstDay: { ...totals.week.firstDay!, count: 0, of: 0 } };
    expect(draw({ totals: { is: "here", value: { ...totals, week: quiet } } })).toContain("New people 22 signed up Dec 17 to 23 · 12 the week before Active on their first day — No sign-ups Dec 16 to 22.");
    const early = { ...totals.week, people: 0, firstDay: { ...totals.week.firstDay!, count: 1, of: 1 } };
    expect(draw({ totals: { is: "here", value: { ...totals, week: early } } })).toContain("Active on their first day 100% 1 of the 1 new person from Dec 16 to 22");
  });

  it("activity that can't be read says so in words, never 0", () => {
    const page = draw({ totals: { is: "here", value: { ...totals, week: { ...totals.week, firstDay: null, firstDayBefore: null, cameBack: null } } } });
    expect(page).toContain("Active on their first day — can't be read right now");
    expect(page).toContain("Came back — can't be read right now");
  });

  it("a range names the month twice only when it crosses one", () => {
    expect(rangeWords("2026-12-17", "2026-12-23")).toBe("Dec 17 to 23");
    expect(rangeWords("2026-11-30", "2026-12-06")).toBe("Nov 30 to Dec 6");
  });
});

describe("the panels", () => {
  it("where they come from has its count and dates, and never drops the ones not recorded", () => {
    const page = draw();
    expect(page).toContain("45 new people, Nov 28 to Dec 23");
    expect(page).toContain("Texted Tex 31 Direct to the site 7 Not recorded 4 Other 2 Invited 1 Search, AI, social 0");
  });

  it("do they stay puts words where there is no number", () => {
    expect(draw()).toContain("Dec 14 to 20 12 6 Too early Nov 23 to 29 9 Not kept Under 5");
  });

  it("a week nobody signed up in has nobody to count, so its cells are dashes", () => {
    const stay = totals.stay.map((w) => ({ ...w, people: 0, firstDay: { is: "under" as const }, secondWeek: { is: "under" as const } }));
    expect(draw({ totals: { is: "here", value: { ...totals, stay } } })).toContain("Dec 14 to 20 0 — — Nov 23 to 29 0 — —");
  });

  it("thousands are written one way in every panel", () => {
    const n = 12345;
    const count = { is: "count" as const, count: n };
    const big: GrowthTotals = {
      ...totals,
      week: { ...totals.week, people: n, before: n, firstDay: { ...totals.week.firstDay!, count: n, of: n }, cameBack: { count: n, of: n }, cameBackBefore: { count: n, of: n } },
      weeks: totals.weeks.map((w) => ({ ...w, people: n })),
      stay: totals.stay.map((w) => ({ ...w, people: n, firstDay: count, secondWeek: count })),
      sources: { ...totals.sources, people: n, tex: n, direct: n },
    };
    const html = renderGrowth(view({ totals: { is: "here", value: big }, steps: { is: "here", value: [{ step: "signed-up", count: 2 * n }, { step: "texted-tex", count: n }] } }), NOW);
    expect(html).toContain("12,345");
    expect(html).not.toMatch(/12345|24690/);
  });

  it("where they stop counts each step against everyone", () => {
    expect(draw()).toContain("Signed up 81 Linked a phone to Tex 64 · 17 haven't Connected Claude, ChatGPT or another AI 7 · 74 haven't Joined a shared workspace 15 · 66 haven't");
    expect(draw({ steps: { is: "here", value: [{ step: "signed-up", count: 81 }, { step: "texted-tex", count: 64, isFloor: true }] } })).toContain("Linked a phone to Tex 64+ ");
  });

  it("the shared bars, with labels, number every bar, pick out one and keep its label on a phone", () => {
    const chart = bars([1, 2, 3], { labels: ["Dec 7", "Dec 14", "Dec 21"], hot: 2, name: "By week" });
    expect(chart.match(/<rect/g)).toHaveLength(3);
    expect(chart).toContain('class="nb hot"');
    expect(chart).toMatch(/class="nl hot"[^>]*>Dec 21</);
    expect(chart).toMatch(/class="nl hp"[^>]*>Dec 14</);
    expect(chart).toContain('aria-label="By week"');
  });
});

describe("states", () => {
  it("loading says so in every panel, with a dash in the tiles and no 0", () => {
    const page = text(renderGrowth(undefined, NOW));
    expect(page.match(/Loading…/g)).toHaveLength(5);
    expect(page.match(/—/g)).toHaveLength(3);
    expect(page).not.toMatch(/\b0\b/);
  });

  it("a read that failed is named in its own panel, with Try again, and the rest stay up", () => {
    const html = renderGrowth(view({ steps: { is: "failed" } }), NOW);
    expect(html.match(/data-act="retry"/g)).toHaveLength(1);
    expect(html).toContain('data-id="steps"');
    expect(text(html)).toContain("signed up Dec 17 to 23");
  });
});

describe("the low-numbers banner", () => {
  const LOW = "There was more than one read takes , so these numbers may be low.";
  const banners = (html: string) => html.match(/class="banner"/g)?.length ?? 0;
  const page = (cut: boolean) => renderGrowth(view({ totals: { is: "here", value: { ...totals, cut } } }), NOW);

  it("shows once, above the numbers, when the server says a read was cut short", () => {
    const html = page(true);
    expect(text(html)).toContain(LOW);
    expect(banners(html)).toBe(1);
    expect(html.indexOf('class="banner"')).toBeLessThan(html.indexOf('class="kpis"'));
    // A warning beside the numbers, not instead of them.
    expect(text(html)).toContain("New people 22 signed up Dec 17 to 23");
  });

  it("stays away when the read was whole, still loading or failed", () => {
    const others = [page(false), renderGrowth(undefined, NOW), renderGrowth(view({ totals: { is: "loading" } }), NOW), renderGrowth(view({ totals: { is: "failed" } }), NOW)];
    for (const html of others) {
      expect(text(html)).not.toContain("may be low");
      expect(banners(html)).toBe(0);
    }
  });
});

describe("who to follow up with", () => {
  const why = (a: Account, lastAt?: number) => followUps(people([a], lastAt === undefined ? {} : { [a.id]: lastAt }), NOW)[0]?.why;

  it("gives the first reason that fits", () => {
    expect(why(account("a", "2026-12-20"))).toBe("Signed up, then never texted Tex or wrote a note");
    expect(why(account("a", "2026-12-15"), on("2026-12-16"))).toBe("Active on the first day, not seen since");
    expect(why(account("a", "2026-12-01"), on("2026-12-18"))).toBe("Used it for longer, then stopped 6 days ago");
    expect(why(account("a", "2026-12-20", { textingPhones: [] }), NOW - DAY)).toBe("No phone linked, so can't text Tex");
    // Silent and with no phone: one row, the first reason.
    expect(why(account("a", "2026-12-20", { textingPhones: [] }))).toBe("Signed up, then never texted Tex or wrote a note");
  });

  it("leaves alone somebody active, and somebody whose first day isn't over", () => {
    expect(why(account("a", "2026-12-01"), NOW - DAY)).toBeUndefined();
    expect(why(account("a", "2026-12-23"))).toBeUndefined();
    expect(why(account("a", "2026-12-22"))).toBeDefined();
  });

  it("an account older than what is kept is never said to have done nothing", () => {
    expect(why(account("a", "2026-10-01"))).toBe("No activity in the last 30 days");
    // The first day everything is kept from, and the day before it.
    expect(why(account("a", "2026-11-25"))).toBe("Signed up, then never texted Tex or wrote a note");
    expect(why(account("a", "2026-11-24"))).toBe("No activity in the last 30 days");
    // Silent for 30 days comes before the missing phone.
    expect(why(account("a", "2026-10-01", { textingPhones: [] }))).toBe("No activity in the last 30 days");
  });

  it("a read that stopped at its limit claims nothing about whoever it cut short, and says some may be missing", () => {
    const cut = (joined: string, lastAt?: number) => {
      const list = people([account("a", joined)], lastAt === undefined ? {} : { a: lastAt });
      return followUps({ ...list, active: { ...list.active!, wholeFrom: "2026-12-12" } }, NOW)[0]?.why;
    };
    // They may have texted on a day that wasn't read, so "No activity in the last 30 days" could be untrue.
    expect(cut("2026-12-11")).toBeUndefined();
    expect(cut("2026-10-01")).toBeUndefined();
    const none = people([]);
    expect(draw({ people: { is: "here", value: { ...none, active: { ...none.active!, wholeFrom: "2026-12-12" } } } })).toContain("some people may be missing here");
    expect(draw()).not.toContain("may be missing");
    expect(cut("2026-12-12")).toBe("Signed up, then never texted Tex or wrote a note");
    expect(cut("2026-12-12", on("2026-12-13"))).toBe("Active on the first day, not seen since");
    // Seen the day after signing up, but the sign-up day itself can't be read: neither claim is made.
    expect(cut("2026-12-11", on("2026-12-12"))).toBeUndefined();
    expect(cut("2026-12-11", on("2026-12-13"))).toBe("Used it for longer, then stopped 11 days ago");
  });

  it("is newest first, without our team, and long lists come in groups", () => {
    const many = Array.from({ length: 12 }, (_, i) => account(`p${i}`, `2026-12-${String(i + 1).padStart(2, "0")}`));
    const rows = followUps(people([...many, account("crew", "2026-12-20", { leftOut: true })]), NOW);
    expect(rows.map((r) => r.account.id)).toEqual(many.map((a) => a.id).reverse());
    expect(draw({ people: { is: "here", value: people(many) } })).toContain("Show all 12");
    const lots = Array.from({ length: 120 }, (_, i) => account(`q${i}`, "2026-12-10"));
    expect(draw({ shown: 50, people: { is: "here", value: people(lots) } })).toContain("Show 50 more of 120");
    expect(draw({ shown: 100, people: { is: "here", value: people(lots) } })).toContain("Show 20 more of 120");
  });

  it("says nobody is left, and says so when activity can't be read", () => {
    expect(draw()).toContain("Nobody to follow up with.");
    const unread: People = { accounts: [account("a", "2026-12-01"), account("b", "2026-12-02", { textingPhones: [] })], active: null };
    expect(followUps(unread, NOW).map((r) => r.account.id)).toEqual(["b"]);
    const page = draw({ people: { is: "here", value: { ...unread, accounts: [] } } });
    expect(page).toContain("We can't read who has been active right now");
    expect(page).not.toContain("Nobody to follow up with.");
  });

  it("escapes a name, and keeps the whole of a long one on hover", () => {
    const html = renderGrowth(view({ people: { is: "here", value: people([account("a", "2026-12-10", { name: '<img src=x onerror="1">' })]) } }), NOW);
    expect(html).not.toContain("<img");
    expect(html).toContain('title="&lt;img src=x onerror=&quot;1&quot;&gt;"');
  });

  it("never calls somebody direct on a guess", () => {
    expect(draw({ people: { is: "here", value: people([account("a", "2026-12-10")]) } })).toContain("wrote a note — Dec 10");
  });
});
