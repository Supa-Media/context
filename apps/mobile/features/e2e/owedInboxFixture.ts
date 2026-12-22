/**
 * The Owed tab on the Mail page fixture (`MailPageFixture.tsx`, SUPA-226): an answer shaped like the gateway's
 * `project_authority { action: "owed" }`, with made-up positions and bots, and "On it" answered in memory. This
 * repository is public: no real names, notes or ids.
 */

import type { Request } from "../console/settings/organization/projectAuthority";
import type { OwedAsk } from "../console/mailPage/useOwed";

const MIN = 60_000;

function items(now: number) {
  return {
    yours: [
      { id: "ob-1", source: "mail", path: "bots/grok-bot/mail/pipeline.md", thread: "t_a1", position: { id: "pos-1", title: "Company lead" }, owedBy: "you", handledBy: "grok-bot", via: "assistant", power: "mail", openedAt: now - 30 * 60 * MIN, dueAt: now - 6 * 60 * MIN, state: "waiting", overdue: true, startedBy: null, mayClaim: true },
      { id: "ob-2", source: "review", path: "projects/search/brief.md", thread: "rv-17", position: { id: "pos-1", title: "Company lead" }, owedBy: "you", handledBy: null, via: "holder", power: null, openedAt: now - 3 * 60 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: true },
      { id: "ob-3", source: "comment", path: "products/search/speed-plan.md", thread: "c_9", position: null, owedBy: "you", handledBy: null, via: "holder", power: null, openedAt: now - 50 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: true },
    ],
    team: [
      { id: "ob-4", source: "mail", path: "inbox/mail/direct/pos-1--pos-2.md", thread: "t_b2", position: { id: "pos-2", title: "Operations lead" }, owedBy: "muse", handledBy: null, via: "holder", power: null, openedAt: now - 4 * 60 * MIN, dueAt: null, state: "working", overdue: false, startedBy: "muse", mayClaim: false },
      { id: "ob-5", source: "mail", path: "areas/operations/finance/mail/ada.md", thread: "t_c3", position: { id: "pos-3", title: "Finance lead" }, owedBy: "finance", handledBy: null, via: "holder", power: null, openedAt: now - 26 * 60 * MIN, dueAt: now - 2 * 60 * MIN, state: "waiting", overdue: true, startedBy: null, mayClaim: false },
    ],
  };
}

export function owedInboxAsk(): OwedAsk {
  const claimed = new Set<string>();
  return async (request: Request) => {
    const now = Date.now();
    // The chart, so seats read as their titles and holders (`positionNames.ts`); the members fixture names no account.
    if (request.action === "chart") {
      return {
        version: 3,
        chart: {
          positions: [
            { id: "pos-1", title: "Company lead", parent: null, actor: "@ada", kind: "human" },
            { id: "pos-2", title: "Operations lead", parent: "pos-1", actor: "muse", kind: "bot" },
            { id: "pos-3", title: "Finance lead", parent: "pos-1", actor: "finance", kind: "bot" },
          ],
        },
      };
    }
    if (request.action === "claim") {
      claimed.add(request.id);
      return { ok: true, claimed: true };
    }
    const { yours, team } = items(now);
    const mine = yours.map((item) => (claimed.has(item.id) ? { ...item, state: "working", startedBy: "you", startedAt: now, mayClaim: false } : item));
    const tally = (list: readonly { state: string; overdue: boolean }[]) => ({
      open: list.length,
      working: list.filter((item) => item.state === "working").length,
      waiting: list.filter((item) => item.state !== "working").length,
      overdue: list.filter((item) => item.overdue).length,
    });
    return { ok: true, at: now, positions: ["pos-1"], yours: mine, team, counts: { yours: tally(mine), team: tally(team) }, more: false };
  };
}
