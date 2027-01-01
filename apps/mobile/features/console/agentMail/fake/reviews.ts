/**
 * A made-up `project_authority` door for Agent Mail tests and fixtures: position reviews answered in memory in the
 * shapes `reviewPane.ts` and `owedInbox.ts` read, with votes recorded so a test can read exactly what was sent.
 * No real positions, reviews or people.
 */

import type { Request } from "../../organization/settings/projectAuthority";
import type { OwedAsk } from "../../mailPage/useOwed";
import type { ReviewStatus } from "../../mailPage/reviewPane";
import type { AskRow } from "../data/types";

export interface FakeReview {
  id: string;
  topic: string;
  revision: number;
  status?: ReviewStatus;
  owed?: readonly string[];
  signers?: readonly string[];
  holds?: readonly string[];
  met?: number;
  reserved?: boolean;
  policy?: string | null;
  escalatesAt?: number | null;
  escalated?: readonly string[];
  withdrawn?: string | null;
  note?: string | null;
  thread?: string | null;
  /** The seat the review's row names, as `project_authority owed` does. */
  position?: { id: string; title: string | null } | null;
  /** False for a review under the team's list (an escalation), true or absent for the reader's own. */
  yours?: boolean;
}

export interface ReviewVoteRequest {
  action: "vote";
  id: string;
  position: string;
  revision: number;
  outcome: "approve" | "changes" | "decline";
  key: string;
}

export interface FakeReviewAuthority {
  ask: OwedAsk;
  /** Every vote asked for, in order, refused ones included. */
  votes: ReviewVoteRequest[];
  /** The reviews as they stand, so a test can change one between reads. */
  reviews: Map<string, FakeReview>;
  /** Refuse the next `n` votes as a dropped answer, leaving the review unchanged. */
  failNextVotes(n: number): void;
}

const tally = (list: readonly unknown[]) => ({ open: list.length, working: 0, waiting: list.length, blocked: 0, overdue: 0 });

export function fakeReviewAuthority({
  reviews = [],
  positions = [],
  gone = [],
  now = () => Date.UTC(2026, 11, 29, 21, 0, 0),
}: {
  reviews?: readonly FakeReview[];
  /** The positions the reader holds, as `owed` answers `positions`. */
  positions?: readonly string[];
  /** Reviews whose `read` is refused, as the gateway does when the reader may no longer open one. */
  gone?: readonly string[];
  now?: () => number;
} = {}): FakeReviewAuthority {
  const kept = new Map<string, FakeReview>();
  for (const each of reviews) kept.set(each.id, { ...each, status: each.status ?? "pending", owed: [...(each.owed ?? [])] });
  const votes: ReviewVoteRequest[] = [];
  let fail = 0;
  const readOf = (review: FakeReview) => ({
    ok: true,
    id: review.id,
    version: 1,
    reserved: review.reserved === true,
    topic: review.topic,
    status: review.status ?? "pending",
    revision: review.revision,
    holds: [...(review.holds ?? [])],
    met: review.met ?? 0,
    owed: [...(review.owed ?? [])],
    signers: [...(review.signers ?? [])],
    withdrawn: review.withdrawn ?? null,
    policy: review.policy ?? null,
    escalatesAt: review.escalatesAt ?? null,
    escalated: [...(review.escalated ?? [])],
    note: review.note ?? null,
    thread: review.thread ?? null,
  });
  const itemOf = (review: FakeReview) => ({
    id: `ob-${review.id}`,
    source: "review",
    path: review.id,
    thread: "req-0",
    topic: review.topic,
    position: review.position ?? null,
    owedBy: "you",
    handledBy: null,
    via: "holder",
    power: null,
    openedAt: now(),
    dueAt: null,
    state: "waiting",
    blockedOn: null,
    blockedUntil: null,
    overdue: false,
    startedBy: null,
    mayClaim: false,
  });
  const ask: OwedAsk = async (request: Request) => {
    if (request.action === "owed") {
      const all = [...kept.values()];
      const yours = all.filter((each) => each.yours !== false).map(itemOf);
      const team = all.filter((each) => each.yours === false).map(itemOf);
      return { ok: true, at: now(), positions: [...positions], yours, team, counts: { yours: tally(yours), team: tally(team) }, more: false };
    }
    if (request.action === "read") {
      if (gone.includes(request.id)) return { ok: false, error: "access" };
      const review = kept.get(request.id);
      return review === undefined ? { ok: false, error: "not_found" } : readOf(review);
    }
    if (request.action === "vote" && "revision" in request && "key" in request) {
      const sent: ReviewVoteRequest = { action: "vote", id: request.id, position: request.position, revision: request.revision, outcome: request.outcome, key: request.key };
      votes.push(sent);
      if (fail > 0) {
        fail -= 1;
        throw new Error("The answer did not come back.");
      }
      const review = kept.get(request.id);
      if (review === undefined || gone.includes(request.id)) throw new Error("The workspace refused this change.");
      if ((review.status ?? "pending") !== "pending" || review.revision !== request.revision) throw new Error("The workspace refused this change.");
      const allowed = [review.position?.id, ...(review.owed ?? []), ...(review.escalated ?? [])].filter((each): each is string => typeof each === "string" && each !== "");
      if (!allowed.includes(request.position)) throw new Error("The workspace refused this change.");
      review.signers = [...(review.signers ?? []), `you for ${request.position}`];
      review.escalated = [];
      if (request.outcome === "approve") {
        review.met = (review.met ?? 0) + 1;
        review.owed = [];
        review.status = "approved";
      } else review.status = request.outcome === "changes" ? "changes-requested" : "declined";
      return { ok: true, id: request.id, status: review.status, holds: [...(review.holds ?? [])], receipt: "rc-fixture" };
    }
    if (request.action === "claim") return { ok: true, claimed: true };
    return { ok: false, error: "unsupported" };
  };
  return {
    ask,
    votes,
    reviews: kept,
    failNextVotes: (n) => void (fail = n),
  };
}

/** The ask row Agent Mail lists for a review: source `review`, its `rv-` id in `note`, no thread or chat. */
export function reviewAskRow(review: Pick<FakeReview, "id" | "topic"> & { ask?: string; from?: string; waiting_on?: string; since?: string }): AskRow {
  return {
    ask: review.ask ?? `ob-${review.id}`,
    thread: null,
    chat: null,
    note: review.id,
    topic: review.topic,
    from: review.from ?? "muse",
    waiting_on: review.waiting_on ?? "pos-2",
    since: review.since ?? new Date(Date.UTC(2026, 11, 29, 12, 0)).toISOString(),
    due_at: null,
    overdue: false,
    approval: true,
    source: "review",
    settles: false,
    title: null,
    with: [],
  };
}
