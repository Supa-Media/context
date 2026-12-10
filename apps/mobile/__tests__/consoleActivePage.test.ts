/**
 * The staff console's Active people page (SUPA-188): the leave-out-staff switch counts what the scorecard's Active
 * humans (non-staff) counts, staff carry a status word only when shown, a handle from the database is escaped, and the empty
 * and 90-day states say why.
 */
import { beforeEach, describe, expect, it } from "@jest/globals";
import { renderActive, type ActiveData } from "../features/admin/console/pages/Active.web";
import { S } from "../features/admin/console/state";

const answer = {
  from: "2026-12-03",
  to: "2026-12-09",
  days: 7,
  truncated: false,
  people: [
    { handle: "maya", lastActive: "2026-12-09", activeDays: 7, staff: false },
    { handle: "crew", lastActive: "2026-12-08", activeDays: 5, staff: true },
    { handle: "<b>x</b>", lastActive: "2026-12-07", activeDays: 2, staff: false },
    { handle: null, lastActive: "2026-12-04", activeDays: 1, staff: false },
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
