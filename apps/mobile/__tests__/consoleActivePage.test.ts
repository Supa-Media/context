/**
 * The staff console's Active people page (SUPA-188): the leave-out-staff switch counts what the scorecard's Active
 * humans (non-staff) counts, staff carry a status word only when shown, a handle from the database is escaped, and the empty
 * and 90-day states say why.
 */
import { beforeEach, describe, expect, it } from "@jest/globals";
import { renderActive, type ActiveData } from "../features/admin/console/pages/Active.web";
import { S } from "../features/admin/console/state";

// Mid-afternoon wherever the suite runs, so a day either side is a day either side.
const NOW = new Date(2026, 11, 9, 15, 0).getTime();
const ago = (days: number) => new Date(2026, 11, 9 - days, 12, 0).getTime();

const answer = {
  from: "2026-12-03",
  to: "2026-12-09",
  days: 7,
  truncated: false,
  people: [
    { handle: "maya", lastAt: ago(0), activeDays: 7, staff: false },
    { handle: "crew", lastAt: ago(1), activeDays: 5, staff: true },
    { handle: "<b>x</b>", lastAt: ago(2), activeDays: 2, staff: false },
    { handle: null, lastAt: ago(5), activeDays: 1, staff: false },
  ],
};
const data = (over: Partial<ActiveData> = {}): ActiveData => ({ answer, notesError: null, failed: false, asked: 7, ...over });

describe("Active people page", () => {
  beforeEach(() => {
    S.d = "7";
    S.f = {};
  });

  it("leaves staff out by default: the count is Active humans (non-staff)", () => {
    const html = renderActive(data());
    expect(html).toContain('<div class="v">3</div>');
    expect(html).toContain("matches Active humans");
    expect(html).not.toContain("@crew");
    expect(html).toContain('Everyone <span class="n">4</span>');
    expect(html).toContain('Leave out staff <span class="n">3</span>');
    expect(html).toContain("Dec 3 – Dec 9 UTC");
    expect(html).toContain("no handle");
    expect(html).toContain("@&lt;b&gt;x&lt;/b&gt;");
  });

  /** Sayo, 2026-12-13 8:06 PM and 12-14 7:03 PM ET: active that night, and the list said "Yesterday". */
  it("says Today and Yesterday by the reader's own clock, not by UTC", () => {
    const html = renderActive(data(), NOW);
    expect(html).toContain("<td>Today</td>");
    expect(html).toContain("<td>Dec 7</td>");
    expect(html).toMatch(/Active today<\/div><div class="v">1</);
    // The same evening, after UTC has turned over: still today until the reader's own midnight.
    const late = new Date(2026, 11, 9, 23, 59).getTime();
    expect(renderActive(data(), late)).toContain("<td>Today</td>");
    const next = renderActive(data(), new Date(2026, 11, 10, 0, 1).getTime());
    expect(next).not.toContain("<td>Today</td>");
    expect(next).toContain("<td>Yesterday</td>");
  });

  it("keeps an actual UTC activity timestamp on Today until the reader's local midnight", () => {
    // This is the timestamp shape returned by peopleActivity. In New York, the
    // server's Dec 10 UTC activity is still on the reader's Dec 9 evening.
    const realActivity = data({
      answer: {
        ...answer,
        from: "2026-12-04",
        to: "2026-12-10",
        people: [{ handle: "maya", lastAt: Date.parse("2026-12-10T01:30:00Z"), activeDays: 3, staff: false }],
      },
    });
    const duringActivity = Date.parse("2026-12-10T02:30:00Z");

    expect(renderActive(realActivity, duringActivity)).toContain("<td>Today</td>");
    expect(renderActive(realActivity, duringActivity)).toMatch(/Active today<\/div><div class="v">1</);
  });

  it("shows only the reader's own today when one day is picked", () => {
    S.d = "1";
    const html = renderActive(data({ answer: { ...answer, days: 2 }, asked: 2 }), NOW);
    expect(html).toContain("@maya");
    expect(html).toContain('1 <span class="sub">of 1</span>');
    expect(html).not.toContain("no handle");
  });

  it("shows staff, as a quiet status word, when Everyone is picked", () => {
    S.f = { who: "all" };
    const html = renderActive(data());
    expect(html).toContain('<div class="v">4</div>');
    expect(html).toContain('@crew</span> <span class="stw"><span class="w">staff</span></span>');
    expect(html).toContain("staff included");
  });

  it("says why when it is empty, loading, cut short, texts-only or asked for 90 days", () => {
    expect(renderActive(data({ answer: { ...answer, people: [answer.people[1]] } }))).toContain("Nobody outside staff was active in the last 7 days.");
    expect(renderActive(undefined)).toContain("Loading…");
    expect(renderActive(data({ answer: { ...answer, truncated: true } }))).toContain("This list was cut short");
    expect(renderActive(data({ notesError: "Analytics is not configured" }))).toContain("Notes couldn't be read.");
    S.d = "90";
    expect(renderActive(data())).toContain("Texts are kept 30 days");
  });
});
