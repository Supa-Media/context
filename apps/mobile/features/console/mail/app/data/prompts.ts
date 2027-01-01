/**
 * Permission prompts in Asks (SUPA-292): what an AI may not do until the person says yes, such as an email Tex wants to
 * send. They are no mail and no row of the workspace: the page joins them to Asks from what `/approvals` answers, which
 * only this app may read, so no bot, rule or other person is ever shown one or can close one. Never kept on the device.
 * Only the shown workspace's are here, as everything on this page is; the person's own others wait in the Tex chat.
 */

import { useEffect, useMemo, useReducer } from "react";
import { askTitle } from "../../../../approvals/askWords";
import type { Approval, DecisionAction, TexText } from "../../../../approvals/gateway";
import type { ApprovalsView } from "../../../../approvals/useApprovals";
import type { ApprovalCardState } from "../../../../tex/chat/approvalTimeline";

export interface Prompt {
  id: string;
  /** What would happen, as the row's title. */
  title: string;
  /** Who asks: the app's name, or "Tex". */
  asker: string;
  createdAt: number;
  expiresAt: number;
  /** What is answered beside the list; null for one Tex asked in its chat, which is answered there. */
  approval: Approval | null;
}

/** The prompts, as the page is handed them. */
export interface PromptsPort {
  waiting: readonly Prompt[];
  /** The one an answer is on its way for. */
  busyId: string | null;
  /** What the last answer that did not take said, or null. */
  problem: string | null;
  /** Some could not be read, so there may be more. */
  failed: boolean;
  decide: (id: string, action: DecisionAction) => void;
  /** How one answered here ended, or null for one not answered here. */
  settled: (id: string) => { prompt: Prompt; state: ApprovalCardState; note: string | null } | null;
  /** Ask again: one answered elsewhere leaves the list. */
  relist: () => void;
  retry: () => void;
}

export const isTex = (asker: string) => asker === "Tex" || asker === "Texts (iMessage)";

const ofApproval = (approval: Approval): Prompt => ({ id: approval.id, title: askTitle(approval), asker: approval.client ?? "An app you connected", createdAt: approval.createdAt, expiresAt: approval.expiresAt, approval });
const ofText = (text: TexText): Prompt => ({ id: text.id, title: askTitle(text), asker: "Tex", createdAt: text.createdAt, expiresAt: text.expiresAt, approval: null });

/**
 * The prompts held in the workspace shown (Dev, 2026-12-23: "scoped to just the workspace we are in"). `view` may hold
 * others too, because the Tex chat shows them wherever the person is. What Tex asked in their chat is held in `own`.
 */
export function promptsOf(view: ApprovalsView, shown: string, own: string | null): PromptsPort {
  const isOwn = own === shown;
  const here = (id: string) => view.heldIn(id) === shown;
  return {
    waiting: [...view.items.filter((each) => here(each.id)).map(ofApproval), ...(isOwn ? view.texts.map(ofText) : [])],
    busyId: view.busyId,
    problem: view.notice?.tone === "warn" ? view.notice.text : null,
    failed: view.phase === "failed" || (isOwn && view.ownFailed),
    decide: view.decide,
    settled: (id) => {
      const found = view.decided.find((each) => each.approval.id === id);
      return found === undefined || !here(id) ? null : { prompt: ofApproval(found.approval), state: found.outcome, note: found.note };
    },
    relist: view.relist,
    retry: view.relist,
  };
}

/** Those still waiting at `now`, newest first. */
export const waitingAt = (prompts: readonly Prompt[], now: number): Prompt[] => prompts.filter((each) => each.expiresAt > now).sort((a, b) => b.createdAt - a.createdAt);

/** A timer holds at most this long; past it the page asks again anyway. */
const LONGEST_MS = 2_000_000_000;

/** The prompts still waiting, drawn again as each runs out. */
export function useWaitingPrompts(port: PromptsPort | null, now: number): Prompt[] {
  const [, again] = useReducer((count: number) => count + 1, 0);
  const rows = port?.waiting;
  const waiting = useMemo(() => waitingAt(rows ?? [], now), [rows, now]);
  const next = waiting.length === 0 ? null : Math.min(...waiting.map((each) => each.expiresAt));
  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(again, Math.min(Math.max(next - now, 0) + 1, LONGEST_MS));
    return () => clearTimeout(timer);
    // One timer for each time to wait for, not one a draw.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [next]);
  return waiting;
}
