/**
 * Permission prompts in Asks (SUPA-292): what an AI may not do until the person says yes, such as an email Tex wants to
 * send. They are no mail and no row of the workspace: the page joins them to Asks from what `/approvals` answers, which
 * only this app may read, so no bot, rule or other person is ever shown one or can close one. Never kept on the device.
 */

import { useEffect, useMemo, useReducer } from "react";
import type { Approval, DecisionAction, TexText } from "../../../approvals/gateway";
import type { ApprovalsView } from "../../../approvals/useApprovals";
import type { ApprovalCardState } from "../../../tex/chat/approvalTimeline";

export interface Prompt {
  id: string;
  /** What would happen, as the row's title. */
  title: string;
  /** Who asks: the app's name, or "Tex". */
  asker: string;
  /** Held in the person's own workspace while another is open. */
  personal: boolean;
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

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);
export const isTex = (asker: string) => asker === "Tex" || asker === "Texts (iMessage)";

const ofApproval = (approval: Approval, personal: boolean): Prompt => ({ id: approval.id, title: sentence(approval.summary), asker: approval.client ?? "An app you connected", personal, createdAt: approval.createdAt, expiresAt: approval.expiresAt, approval });
const ofText = (text: TexText, personal: boolean): Prompt => ({ id: text.id, title: sentence(text.summary), asker: "Tex", personal, createdAt: text.createdAt, expiresAt: text.expiresAt, approval: null });

/** The prompts of the workspace shown and of the person's own; any other workspace's stay in the Tex chat. */
export function promptsOf(view: ApprovalsView, shown: string, own: string | null): PromptsPort {
  const personal = own !== null && own !== shown;
  const here = (id: string) => view.heldIn(id) === shown || (own !== null && view.heldIn(id) === own);
  return {
    waiting: [...view.items.filter((each) => here(each.id)).map((each) => ofApproval(each, personal && view.heldIn(each.id) === own)), ...view.texts.map((each) => ofText(each, personal))],
    busyId: view.busyId,
    problem: view.notice?.tone === "warn" ? view.notice.text : null,
    failed: view.phase === "failed" || (view.phase === "listed" && view.ownFailed),
    decide: view.decide,
    settled: (id) => {
      const found = view.decided.find((each) => each.approval.id === id);
      return found === undefined ? null : { prompt: ofApproval(found.approval, personal && view.heldIn(id) !== shown), state: found.outcome, note: found.note };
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
