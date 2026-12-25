/**
 * Growth: are we growing, where people come from, and whether they stay (SUPA-364). The words and the drawing are in
 * `growthView.ts`. Its three reads are separate and none of them throws, so one that fails is named in its own panel,
 * with Try again, and the rest of the page stays up. Read once a visit: each looks at whole tables.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { useConvex, type ConvexReactClient } from "convex/react";
import { api } from "@context/convex/_generated/api";
import { go } from "../state";
import type { ConsolePage } from "../types";
import { FIRST_ROWS, ROW_GROUP, renderGrowth, type Account, type GrowthTotals, type GrowthView, type People, type Read, type StepCount } from "./growthView";

/** Accounts a page: well under Convex's per-call read limits, as the People page asks. */
const ACCOUNTS_PAGE = 100;
const DAYS = 30;

/** One read that keeps its failure to itself. `load` must be stable. */
function useRead<T>(load: () => Promise<T>): [Read<T>, () => void] {
  const [asked, setAsked] = useState(0);
  const [read, setRead] = useState<Read<T>>({ is: "loading" });
  useEffect(() => {
    let live = true;
    setRead({ is: "loading" });
    load().then(
      (value) => live && setRead({ is: "here", value }),
      () => live && setRead({ is: "failed" }),
    );
    return () => {
      live = false;
    };
  }, [load, asked]);
  return [read, useCallback(() => setAsked((n) => n + 1), [])];
}

async function readTotals(convex: ConvexReactClient): Promise<GrowthTotals> {
  const { totals } = await convex.action(api.functions.consolePeopleActivity.peopleActivity, { totals: true });
  if (totals === undefined) throw new Error("no counts in the answer");
  return totals;
}

async function readSteps(convex: ConvexReactClient): Promise<StepCount[]> {
  return (await convex.query(api.functions.admin.censusReport, { days: DAYS, leaveOutStaff: true })).growthFunnel;
}

/** Every account, a page at a time, and when each was last active. */
async function readPeople(convex: ConvexReactClient): Promise<People> {
  const activity = convex.action(api.functions.consolePeopleActivity.peopleActivity, { window: DAYS });
  // Heard now, so a failure while the accounts are still coming is not an unhandled one.
  activity.catch(() => undefined);
  const accounts: Account[] = [];
  let cursor: string | null = null;
  for (;;) {
    const answer: Awaited<ReturnType<typeof accountsAt>> = await accountsAt(convex, cursor);
    for (const a of answer.page)
      accounts.push({ id: a.userId, name: a.name, handle: a.handle, emails: a.emails, phone: a.phone, textingPhones: a.textingPhones, joinedAt: a.joinedAt, from: a.from, leftOut: a.staff || a.test || a.archived });
    if (answer.isDone) break;
    cursor = answer.continueCursor;
  }
  const { active, notesError } = await activity;
  // Without the app's saves, somebody who only writes notes would read as gone.
  return { accounts, active: active === undefined || notesError !== null ? null : active };
}
const accountsAt = (convex: ConvexReactClient, cursor: string | null) =>
  convex.query(api.functions.consolePeople.accountsPage, { paginationOpts: { numItems: ACCOUNTS_PAGE, cursor } });

export function useGrowth(): GrowthView {
  const convex = useConvex();
  const [totals, totalsAgain] = useRead(useCallback(() => readTotals(convex), [convex]));
  const [steps, stepsAgain] = useRead(useCallback(() => readSteps(convex), [convex]));
  const [people, peopleAgain] = useRead(useCallback(() => readPeople(convex), [convex]));
  const [shown, setShown] = useState(FIRST_ROWS);
  // Stable between renders: the shell draws again whenever this object changes.
  return useMemo(
    () => ({
      totals,
      steps,
      people,
      shown,
      retry: (what) => ({ totals: totalsAgain, steps: stepsAgain, people: peopleAgain })[what](),
      showMore: () => setShown((n) => (n < ROW_GROUP ? ROW_GROUP : n + ROW_GROUP)),
    }),
    [totals, steps, people, shown, totalsAgain, stepsAgain, peopleAgain],
  );
}

export const growthPageNext: ConsolePage<GrowthView> = {
  key: "growth",
  line: "Are we growing, where people come from, and whether they stay.",
  windowed: false,
  useData: useGrowth,
  render: (d) => renderGrowth(d),
  acts: {
    retry: (el, d) => d?.retry(el.dataset.id as Parameters<GrowthView["retry"]>[0]),
    more: (_el, d) => d?.showMore(),
    person: (el) => go("people", [], el.dataset.id ?? null),
  },
};
