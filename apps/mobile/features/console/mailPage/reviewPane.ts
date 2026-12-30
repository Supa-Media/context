/**
 * A position review opened from the Owed tab (SUPA-236, `@supa projects/organization-and-authority/position-approvals/
 * brief.md`, the mock under "Mocks"): what the review says, who works it now, and the one way to decide it, a vote on the
 * current revision. Read with `project_authority { action: "read", id: "rv-…" }` and decided with `vote`, the same calls
 * an agent makes over MCP (`apps/mcp/src/approvals/reviewAction.js`). Pure: no React, no network.
 *
 * What a review answer holds: ids, the topic, positions, revisions, signer lines ("bot-b for pos-2"), times and, when
 * the reader can open it, the path of the note (and thread) being reviewed. Never a message's words. The gateway decides who may read and vote; nothing here widens that.
 */

import { holderName, positionTitle, positionWords } from "./positionNames";
import { nameOf } from "./model";

export const REVIEW_PATH = /^rv-[a-f0-9]{32}$/;

/** A review row of the Owed tab: its path is the review's own `rv-` id, not a note. */
export const isReviewRow = (item: { source: string; path: string }): boolean => item.source === "review" && REVIEW_PATH.test(item.path);

export type ReviewStatus = "pending" | "changes-requested" | "approved" | "declined" | "withdrawn";

export interface ReviewView {
  readonly id: string;
  readonly topic: string;
  readonly status: ReviewStatus;
  readonly revision: number;
  readonly holds: readonly string[];
  readonly reserved: boolean;
  readonly met: number;
  /** The positions that work what is still owed: the named one while held, else its first held manager. */
  readonly owed: readonly string[];
  readonly signers: readonly string[];
  readonly withdrawn: string | null;
  readonly policy: string | null;
  readonly escalatesAt: number | null;
  /** Where unmet requirements have escalated to, after the policy's wait. */
  readonly escalated: readonly string[];
  /** The note being reviewed and the thread in it, only when the reader can open that note. */
  readonly note: string | null;
  readonly thread: string | null;
}

const STATUSES = new Set<ReviewStatus>(["pending", "changes-requested", "approved", "declined", "withdrawn"]);
const text = (value: unknown): value is string => typeof value === "string" && value !== "";
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter(text) : []);

/** The gateway's `read` answer for a review, or null when it is not one. */
export function reviewFrom(body: unknown): ReviewView | null {
  if (body === null || typeof body !== "object") return null;
  const b = body as Record<string, unknown>;
  if (b.ok !== true || !text(b.id) || !STATUSES.has(b.status as ReviewStatus) || !Number.isSafeInteger(b.revision)) return null;
  return {
    id: b.id,
    topic: text(b.topic) ? b.topic : "Review",
    status: b.status as ReviewStatus,
    revision: b.revision as number,
    holds: texts(b.holds),
    reserved: b.reserved === true,
    met: Number.isSafeInteger(b.met) ? (b.met as number) : 0,
    owed: texts(b.owed),
    signers: texts(b.signers),
    withdrawn: text(b.withdrawn) ? b.withdrawn : null,
    policy: text(b.policy) ? b.policy : null,
    escalatesAt: Number.isSafeInteger(b.escalatesAt) ? (b.escalatesAt as number) : null,
    escalated: texts(b.escalated),
    note: text(b.note) ? b.note : null,
    thread: text(b.note) && text(b.thread) ? b.thread : null,
  };
}

/** A seat in words ("Product lead (Ari)"), never `pos-20`. */
export const seatWords = (id: string): string => positionWords(id) ?? id;

const list = (ids: readonly string[]): string => {
  const words = [...new Set(ids)].map(seatWords);
  return words.length <= 1 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;
};

/**
 * The position the reader decides as: the row's own seat when it is theirs, else a seat of theirs that works it now (a
 * vacancy's manager) or that it escalated to. Null when none of theirs may decide it, so no button is drawn.
 */
export function actingSeat(view: ReviewView, row: { position: { id: string } | null }, mine: readonly string[]): string | null {
  const candidates = [row.position?.id, ...view.owed, ...view.escalated].filter(text);
  return candidates.find((id) => mine.includes(id)) ?? null;
}

/** The state in words that say why (UI guide, section 7), and its tone. */
export function reviewState(view: ReviewView): { words: string; tone: "ok" | "waiting" | "blocked" | "done" } {
  if (view.status === "approved") return { words: `Approved · revision ${view.revision}`, tone: "done" };
  if (view.status === "declined") return { words: "Declined", tone: "blocked" };
  if (view.status === "withdrawn") return { words: "Withdrawn by the requester", tone: "done" };
  if (view.status === "changes-requested") return { words: "Changes requested · back with the requester", tone: "waiting" };
  const waiting = view.owed.length > 0 ? `Waiting on ${list(view.owed)}` : "Waiting on a decision";
  return { words: view.escalated.length > 0 ? `${waiting} · escalated to ${list(view.escalated)}` : waiting, tone: "waiting" };
}

/** The lines under the state: holds, who signed, the policy, a withdrawal. Plain facts, one each. */
export function reviewFacts(view: ReviewView, now: number = Date.now()): string[] {
  const out: string[] = [];
  out.push(`Revision ${view.revision} is current${view.met > 0 ? ` · ${view.met} met` : ""}`);
  if (view.holds.length > 0) out.push(`${view.holds.length === 1 ? "Separate hold" : "Separate holds"} · ${view.holds.join(", ")} · approval doesn't clear ${view.holds.length === 1 ? "it" : "them"}`);
  if (view.reserved) out.push("Reserved · only the position's holder decides, never an assistant");
  if (view.policy !== null) {
    const due = view.escalatesAt;
    const rule = ruleWords(view.policy);
    out.push(due === null ? rule : due <= now ? `${rule} · waited past its limit, so it went up a level` : `${rule} · goes up a level ${new Date(due).toLocaleString()}`);
  }
  if (view.withdrawn !== null) out.push(`Withdrawn · ${signerWords(view.withdrawn)}`);
  return out;
}

const sentence = (slug: string) => {
  const words = slug.split(/[-_\s]+/).filter((part) => part !== "").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** A policy's area and decision ("growth/release") in words: "Release rule in Growth". Never the id. */
export function ruleWords(policy: string): string {
  const at = policy.lastIndexOf("/");
  if (at <= 0 || at === policy.length - 1) return `${sentence(policy.replace(/\//g, " "))} rule`;
  // A policy id, not a note path: its area is the part before the decision.
  const area = policy.slice(policy.lastIndexOf("/", at - 1) + 1, at);
  return `${sentence(policy.slice(at + 1))} rule in ${sentence(area)}`;
}

/** Whoever an actor id is: the name the chart gives its seat's holder, else its words ("muse" → "Muse"). */
const actorWords = (actor: string): string => holderName(actor) ?? nameOf(actor);

/**
 * A signer line from the store ("muse for pos-2", "muse for user-a, under personal") in words: who signed, for which
 * position by its title alone ("Muse for Operations lead"), and an assistant's power when it signed under one.
 */
export function signerWords(line: string): string {
  const match = /^(.+?) for (.+?)(?:, under ([a-z]+))?$/.exec(line.trim());
  if (match === null) return line.replace(/\bpos-[1-9]\d*\b/g, (id) => seatWords(id));
  const [, actor, seat, under] = match as unknown as [string, string, string, string | undefined];
  const forWhom = /^pos-[1-9]\d*$/.test(seat) ? (positionTitle(seat) ?? seatWords(seat)) : actorWords(seat);
  const by = actor === "you" ? "You" : actorWords(actor);
  return under === undefined ? `${by} for ${forWhom}` : `${by} for ${forWhom} · as their assistant, under the ${under} power`;
}

/** What the link to the reviewed note says: the thread when it names one, else the note. */
export function aboutWords(view: Pick<ReviewView, "note" | "thread">, title: (path: string) => string): string | null {
  if (view.note === null) return null;
  return `${view.thread === null ? "Open the note" : "Open the thread"} · ${title(view.note)}`;
}

export type ReviewOutcome = "approve" | "changes" | "decline";

/** The vote the buttons send: on the revision the reader saw, with a key so a retry never votes twice. */
export function reviewVote(view: ReviewView, as: string, outcome: ReviewOutcome, key: string) {
  return { action: "vote" as const, id: view.id, position: as, revision: view.revision, outcome, key };
}

/** What the pane says after a vote went through. */
export function votedWords(outcome: ReviewOutcome, view: ReviewView, as: string): string {
  const holds = view.holds.length > 0 ? ` ${view.holds.join(", ")} ${view.holds.length === 1 ? "hold remains" : "holds remain"} open.` : "";
  if (outcome === "approve") return `Approved revision ${view.revision} as ${seatWords(as)}.${holds}`;
  if (outcome === "changes") return "Changes requested. The same review went back to the requester.";
  return "Declined. Nothing more is owed on this review.";
}

/**
 * Why a vote didn't land, told from the review read again just after: a new revision, already decided, or no longer
 * the reader's to decide (a handover).
 */
export function refusedWords(before: ReviewView, after: ReviewView | null, as: string): string {
  if (after === null) return "This review is no longer yours to decide.";
  if (after.revision !== before.revision) return `Revision ${after.revision} is current. Read it before you decide.`;
  if (after.status !== "pending") return "This review was decided while you had it open.";
  if (!after.owed.includes(as) && !after.escalated.includes(as)) return `This review moved to ${list(after.owed) || "another position"}.`;
  return "That didn't go through. Check the review and try again.";
}
