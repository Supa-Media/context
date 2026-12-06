/**
 * Agent proposals on the Projects List (`projects/projects-page-redesign/agent-proposals.md`, Steve Jobs's sign-off,
 * 2026-12-05; the gateway half is `apps/mcp/src/http/proposals.js`), behind `projects.agent-proposals`, staff first.
 *
 * An agent's change to a project's rank, owner, status or area is held by the gateway and waits on the project's row:
 * "Hermes proposes rank 3 · Approve · Decline". Pure: no React, no network.
 *
 * - `proposalsOf` reads the route's `{ proposals }` answer, dropping anything not shaped like one.
 * - `proposalFor` picks the one a row shows: the note's, rank first, then status, owner and area.
 * - `proposalWords` is the row's sentence.
 * - `approvePlans` is the write an Approve makes, through the same planning a person's own change uses: a rank is
 *   placed as a drag places it (`renumber`, every rank 1..N, each write stamped `ranked-by` the viewer), and any
 *   other field is one property write. Each comes with the page's undo.
 */

import { planSet } from "../tasks/taskEdits";
import type { Planned } from "../tasks/taskWrites";
import type { FolderItem } from "../model";
import type { PropertyWriteValue } from "../../listBlock/writeProperty";
import { rankOf } from "../taskProps";
import { rankPlans, renumber, type RankRow, type RankStamp } from "./rankMoves";

/** The four fields the gateway holds, in the order a row shows them. */
export const PROPOSAL_FIELDS = ["priority", "status", "owner", "area"] as const;
export type ProposalField = (typeof PROPOSAL_FIELDS)[number];

/** One pending proposal, as `POST /files/proposals` `{ folder }` lists it (`shownProposal`). */
export interface AgentProposal {
  readonly id: string;
  /** The note it is for. */
  readonly path: string;
  readonly field: ProposalField;
  /** The value proposed; null clears the field. */
  readonly value: PropertyWriteValue;
  /** The value the note had when it was proposed. */
  readonly from: PropertyWriteValue;
  /** The bot or client the agent's write was shown as; null when the gateway knew neither. */
  readonly by: string | null;
  /** Milliseconds. */
  readonly expiresAt: number | null;
}

const ID = /^p_[a-z0-9]{12}$/;

function valueOf(raw: unknown): PropertyWriteValue | undefined {
  if (raw === null) return null;
  if (typeof raw === "string") return raw;
  if (typeof raw === "number" && Number.isFinite(raw)) return String(raw);
  if (Array.isArray(raw) && raw.every((each) => typeof each === "string")) return raw as string[];
  return undefined;
}

/** The pending proposals in a list answer; anything malformed is left out rather than drawn wrong. */
export function proposalsOf(body: unknown): AgentProposal[] {
  const list = body !== null && typeof body === "object" ? (body as { proposals?: unknown }).proposals : undefined;
  if (!Array.isArray(list)) return [];
  const found: AgentProposal[] = [];
  for (const raw of list) {
    if (raw === null || typeof raw !== "object") continue;
    const each = raw as Record<string, unknown>;
    const field = PROPOSAL_FIELDS.find((name) => name === each.field);
    const value = valueOf(each.value);
    const from = valueOf(each.from);
    if (typeof each.id !== "string" || !ID.test(each.id) || typeof each.path !== "string" || field === undefined || value === undefined) continue;
    if (each.state !== undefined && each.state !== "pending") continue;
    found.push({
      id: each.id,
      path: each.path,
      field,
      value,
      from: from ?? null,
      by: typeof each.by === "string" && each.by.trim() !== "" ? each.by.trim() : null,
      expiresAt: typeof each.expires_at === "number" ? each.expires_at : null,
    });
  }
  return found;
}

/** Whether a proposal is for this row's note: the note it writes to, or the row itself. */
export function isFor(proposal: AgentProposal, item: Pick<FolderItem, "path" | "target">): boolean {
  return proposal.path === item.target || proposal.path === item.path;
}

/** The proposal a row shows, one at a time: rank first, then status, owner and area. Null for none. */
export function proposalFor(proposals: readonly AgentProposal[], item: Pick<FolderItem, "path" | "target">): AgentProposal | null {
  const mine = proposals.filter((each) => isFor(each, item));
  for (const field of PROPOSAL_FIELDS) {
    const found = mine.find((each) => each.field === field);
    if (found !== undefined) return found;
  }
  return null;
}

/** How many proposals wait on a row, the one shown included. */
export function proposalCount(proposals: readonly AgentProposal[], item: Pick<FolderItem, "path" | "target">): number {
  return proposals.filter((each) => isFor(each, item)).length;
}

const FIELD_WORDS: Record<ProposalField, string> = { priority: "rank", status: "status", owner: "owner", area: "area" };

function shown(value: PropertyWriteValue): string {
  if (value === null) return "";
  return typeof value === "string" ? value.trim() : value.join(", ");
}

/** What the change is: "rank 3", "status done", "no owner". */
export function changeWords(proposal: Pick<AgentProposal, "field" | "value">): string {
  const value = shown(proposal.value);
  return value === "" ? `no ${FIELD_WORDS[proposal.field]}` : `${FIELD_WORDS[proposal.field]} ${value}`;
}

/** The row's sentence: "Hermes proposes rank 3". */
export function proposalWords(proposal: AgentProposal): string {
  return `${proposal.by ?? "An agent"} proposes ${changeWords(proposal)}`;
}

/**
 * The writes an Approve makes. A rank goes where a drag would put it among the ranked projects (`rows`), every rank
 * that moves renumbered and stamped; a rank that is not a whole number above 0 is refused, as the List cannot place
 * it. Any other field is one write of the value proposed. A value the note already has is refused as unchanged.
 */
export function approvePlans(rows: readonly RankRow[], item: RankRow, proposal: AgentProposal, stamp: RankStamp): Planned[] {
  if (proposal.field !== "priority") {
    return [planSet(item, [[proposal.field, proposal.value]], `Approved ${changeWords(proposal)} for ${item.path}.`, `${item.path} already has that ${FIELD_WORDS[proposal.field]}.`)];
  }
  if (proposal.value === null) return rankPlans(renumber(rows, item.path, null, true), stamp);
  // Read as the List reads a rank (`rankOf`: "3" or "#3"), so every rank the List can draw can be approved.
  const rank = rankOf({ priority: proposal.value }) ?? NaN;
  if (!Number.isInteger(rank) || rank < 1) return [{ ok: false, problem: `${proposal.by ?? "The agent"} proposed a rank the List cannot place: ${shown(proposal.value)}.` }];
  // The rank the project takes is the place it lands among the others: before the one that holds that place now.
  const others = rows
    .filter((row) => row.path !== item.path)
    .map((row, at) => ({ row, at, rank: rankOf(row.properties) }))
    .filter((each): each is { row: RankRow; at: number; rank: number } => each.rank !== null)
    .sort((a, b) => a.rank - b.rank || a.at - b.at);
  const before = others[rank - 1]?.row.path ?? null;
  const changes = renumber(rows, item.path, before, false);
  if (changes.length === 0) return [{ ok: false, problem: `${item.path} already has that rank.` }];
  return rankPlans(changes, stamp);
}

/** Whether two reads of a proposal ask for the same change (a newer proposal for the field merges into the same id). */
export function sameAsk(a: Pick<AgentProposal, "field" | "value">, b: Pick<AgentProposal, "field" | "value">): boolean {
  const text = (value: PropertyWriteValue) => (value === null ? null : typeof value === "string" ? value.trim() : value.join("\n"));
  return a.field === b.field && text(a.value) === text(b.value);
}

/** Whether an Approve's writes are all "already has that": the note holds the value, so there is nothing to write. */
export function alreadyHeld(plans: readonly Planned[]): boolean {
  return plans.length > 0 && plans.every((plan) => !plan.ok && / already has that /.test(plan.problem));
}

/** The toast after an Approve, from the count of notes written. */
export function approvedMessage(proposal: AgentProposal, count: number): string {
  const what = changeWords(proposal);
  return count <= 1 ? `Approved ${what}` : `Approved ${what} · ${count} projects re-ranked`;
}

/** The toast after a Decline. */
export function declinedMessage(proposal: AgentProposal, mailed: boolean): string {
  const who = proposal.by ?? "The agent";
  return mailed ? `Declined ${changeWords(proposal)} · ${who} is told by mail` : `Declined ${changeWords(proposal)}`;
}

/** What a settle that did not land says, by why. */
export function settleProblem(why: SettleRefusal): string {
  if (why === "answered") return "That proposal was already answered or has expired.";
  if (why === "forbidden") return "Only somebody who can edit this project can answer it.";
  if (why === "gone") return "That proposal is not there any more.";
  return "That did not go through. Try again.";
}

export type SettleRefusal = "answered" | "forbidden" | "gone" | "failed";
export type SettleAnswer = { readonly ok: true; readonly mailed: boolean } | { readonly ok: false; readonly why: SettleRefusal };

/**
 * Marks an Approve whose write has landed, trying once more when the first answer was a failure that may pass on a
 * second try (a network failure, a 5xx, two answers at once). A final answer (answered, forbidden, gone) is not
 * retried. Without it, a change that was applied would lapse as "No answer" for its agent (Bug Basher, 2026-12-06).
 */
export async function settleAfterWrite(settle: () => Promise<SettleAnswer>): Promise<SettleAnswer> {
  const first = await settle();
  return !first.ok && first.why === "failed" ? settle() : first;
}

/** Reads a settle answer by its status and body. */
export function settleAnswerOf(status: number | null, body: unknown): SettleAnswer {
  if (status === 200) {
    const mailed = body !== null && typeof body === "object" && (body as { mailed?: unknown }).mailed === true;
    return { ok: true, mailed };
  }
  // A 409 is either an answer already given (or an expiry) or two answers at once; only the first is final.
  if (status === 409) return { ok: false, why: body !== null && typeof body === "object" && (body as { status?: unknown }).status === "already_answered" ? "answered" : "failed" };
  if (status === 403) return { ok: false, why: "forbidden" };
  if (status === 404) return { ok: false, why: "gone" };
  return { ok: false, why: "failed" };
}
