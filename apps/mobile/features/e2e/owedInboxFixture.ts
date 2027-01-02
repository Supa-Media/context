/**
 * The Owed tab on the Mail page fixture (`MailPageFixture.tsx`, SUPA-226): an answer shaped like the gateway's
 * `project_authority { action: "owed" }`, with made-up positions and bots, and "On it" answered in memory. This
 * repository is public: no real names, notes or ids.
 */

import type { Request } from "../../../../packages/organization/screens/settings/projectAuthority";
import type { OwedAsk } from "../../../../packages/mail/screens/page/useOwed";

const MIN = 60_000;

/**
 * Two position reviews (SUPA-236), as `project_authority { action: "read" }` answers them: one the reader's seat owes on
 * revision 4 with a separate Finance hold, about a direct thread the reader can open, and one on the Finance lead,
 * whose wait under the release rule has passed and which names no note. A third the reader may no longer read
 * (`GONE`) shows the pane's "can't be opened" state.
 */
const RELEASE = "rv-0000000000000000000000000000a001";
const COPY = "rv-0000000000000000000000000000a002";
const GONE = "rv-0000000000000000000000000000a003";
type FixtureReview = { note?: string; thread?: string; status: string; revision: number; owed: string[]; signers: string[]; holds: string[]; met: number; policy?: string; escalated?: string[]; escalatesAt?: number };
function reviews(now: number): Record<string, FixtureReview & { topic: string }> {
  return {
    [RELEASE]: { topic: "Release checklist", note: "inbox/mail/direct/pos-1--pos-2.md", thread: "t_b2", status: "pending", revision: 4, owed: ["pos-1"], signers: ["muse for pos-2"], holds: ["Finance"], met: 1 },
    [COPY]: { topic: "Pricing page copy", status: "pending", revision: 2, owed: ["pos-3"], signers: [], holds: [], met: 0, policy: "growth/release", escalated: ["pos-1"], escalatesAt: now - 30 * MIN },
  };
}

function items(now: number) {
  return {
    yours: [
      { id: "ob-1", source: "mail", path: "bots/grok-bot/mail/pipeline.md", thread: "t_a1", position: { id: "pos-1", title: "Company lead" }, owedBy: "you", handledBy: "grok-bot", via: "assistant", power: "mail", openedAt: now - 30 * 60 * MIN, dueAt: now - 6 * 60 * MIN, state: "waiting", overdue: true, startedBy: null, mayClaim: true },
      { id: "ob-2", source: "review", path: RELEASE, thread: "req-0", topic: "Release checklist", position: { id: "pos-1", title: "Company lead" }, owedBy: "you", handledBy: null, via: "holder", power: null, openedAt: now - 3 * 60 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: true },
      { id: "ob-3", source: "comment", path: "products/search/speed-plan.md", thread: "c_9", position: null, owedBy: "you", handledBy: null, via: "holder", power: null, openedAt: now - 50 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: true },
    ],
    team: [
      { id: "ob-4", source: "mail", path: "inbox/mail/direct/pos-1--pos-2.md", thread: "t_b2", position: { id: "pos-2", title: "Operations lead" }, owedBy: "muse", handledBy: null, via: "holder", power: null, openedAt: now - 4 * 60 * MIN, dueAt: null, state: "working", overdue: false, startedBy: "muse", mayClaim: false },
      { id: "ob-6", source: "review", path: COPY, thread: "req-0", topic: "Pricing page copy", position: { id: "pos-3", title: "Finance lead" }, owedBy: "pos-3", handledBy: null, via: "holder", power: null, openedAt: now - 9 * 60 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: false },
      { id: "ob-7", source: "review", path: GONE, thread: "req-0", topic: "Vendor contract", position: { id: "pos-3", title: "Finance lead" }, owedBy: "pos-3", handledBy: null, via: "holder", power: null, openedAt: now - 12 * 60 * MIN, dueAt: null, state: "waiting", overdue: false, startedBy: null, mayClaim: false },
      { id: "ob-5", source: "mail", path: "areas/operations/finance/mail/ada.md", thread: "t_c3", position: { id: "pos-3", title: "Finance lead" }, owedBy: "finance", handledBy: null, via: "holder", power: null, openedAt: now - 26 * 60 * MIN, dueAt: now - 2 * 60 * MIN, state: "waiting", overdue: true, startedBy: null, mayClaim: false },
    ],
  };
}

export function owedInboxAsk(): OwedAsk {
  const claimed = new Set<string>();
  let held: Record<string, FixtureReview & { topic: string }> | null = null;
  return async (request: Request) => {
    const now = Date.now();
    const open = (held ??= reviews(now));
    if (request.action === "read" && request.id === GONE) return { ok: false, error: "access" };
    if (request.action === "read" && open[request.id]) return { ok: true, id: request.id, version: 1, reserved: false, ...open[request.id] };
    if (request.action === "vote" && "revision" in request && open[request.id]) {
      const review = open[request.id]!;
      if (review.status !== "pending" || review.revision !== request.revision) throw new Error("The workspace refused this change.");
      review.signers = [...review.signers, `you for ${request.position}`];
      review.escalated = [];
      if (request.outcome === "approve") {
        review.met += 1;
        review.owed = [];
        review.status = "approved";
      } else review.status = request.outcome === "changes" ? "changes-requested" : "declined";
      return { ok: true, id: request.id, status: review.status, holds: review.holds, receipt: "rc-fixture" };
    }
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
    const decided = (item: { path: string }) => !open[item.path] || open[item.path]!.status === "pending";
    const all = items(now);
    const yours = all.yours.filter(decided);
    const team = all.team.filter(decided);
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
