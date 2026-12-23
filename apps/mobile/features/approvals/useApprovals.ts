import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import type { GrantRefresh } from "../agent/consoleGrantCache";
import { useConsoleGrant } from "../agent/useConsoleGrant";
import { onReturnToApp } from "../app/returnToApp";
import { readWithWakeRetry } from "../app/wakeRetry";
import { decisionNotice } from "./copy";
import {
  GONE_SENTENCE,
  UNREACHABLE_SENTENCE,
  approvalsEndpoint,
  decisionRequest,
  readDecision,
  readListing,
  type Approval,
  type DecisionAction,
} from "./gateway";

/**
 * An approval this console answered, kept so its card can show what happened.
 * `gone` is one the gateway no longer held when the answer came.
 */
export interface DecidedApproval {
  approval: Approval;
  outcome: "approved" | "declined" | "gone";
  /** What the person is told about it, or `null`. */
  note: string | null;
}

/** What the approvals surface draws, and the two things a person can do. */
export interface ApprovalsView {
  /** Whether this console can ask at all. False means the tab is not shown. */
  available: boolean;
  /** `idle` before the first answer, `listed` once one came back, `failed` when the last try did not. */
  phase: "idle" | "listed" | "failed";
  /** True while a listing is in flight. */
  loading: boolean;
  /** What is waiting, as the gateway last listed it, minus anything decided here. */
  items: Approval[];
  /** What this console answered since it opened, kept until the scope changes. A re-list never drops it. */
  decided: DecidedApproval[];
  /** The sentence for a failed listing, `null` otherwise. */
  error: string | null;
  /** The approval a decision is in flight for. Its row is held until it settles. */
  busyId: string | null;
  /** What happened after the last decision, or `null`. */
  notice: { tone: "ok" | "warn"; text: string } | null;
  refresh: () => void;
  decide: (id: string, action: DecisionAction) => void;
}

interface State {
  phase: ApprovalsView["phase"];
  loading: boolean;
  items: Approval[];
  decided: DecidedApproval[];
  error: string | null;
  busyId: string | null;
  notice: ApprovalsView["notice"];
}

/** How often an open console asks again, so an approval raised after it opened shows up. */
export const RELIST_MS = 60_000;

const EMPTY: State = { phase: "idle", loading: false, items: [], decided: [], error: null, busyId: null, notice: null };

/**
 * Takes an answered approval off the waiting list and onto the decided one.
 * An id that is no longer listed moves nothing, and only the notice changes.
 */
function moveDecided(
  s: State,
  id: string,
  outcome: DecidedApproval["outcome"],
  note: string,
  notice: ApprovalsView["notice"],
): State {
  const approval = s.items.find((item) => item.id === id);
  return {
    ...s,
    busyId: null,
    items: s.items.filter((item) => item.id !== id),
    decided: approval === undefined ? s.decided : [...s.decided, { approval, outcome, note }],
    notice,
  };
}

/**
 * The approvals this person has waiting, and their yes or no.
 *
 * ## The same grant as the agent, and the same rule about it
 *
 * The gateway authenticates with an OAuth token, so this asks for one through
 * `useConsoleGrant` — the grant cache the agent, the editor and presence share
 * for this workspace. It is held in memory and never written anywhere, and a
 * refused token is replaced **once**, never in a loop. The reasoning is in
 * `useAgentEngine.ts`; this follows it exactly.
 *
 * ## Why it lists on mount
 *
 * The tab carries a count, and a count that is only known after somebody opens
 * the tab says nothing is waiting when something is. So it lists as soon as it
 * is enabled, and again whenever the person asks.
 *
 * ## Stale answers are dropped
 *
 * Each workspace and each mount is an epoch. An answer that comes back for an
 * earlier one — the context changed, the console closed — is discarded, so a
 * list for one context never shows on another, and a decision made in one
 * never settles a row in the next.
 *
 * A decision moves its approval into `decided` rather than dropping it, so the
 * chat can show what was answered; a re-list never empties `decided`.
 */
export function useApprovals(options: {
  /** The workspace the console is showing, or `null` before one is chosen. */
  workspaceId: string | null;
  /**
   * Every workspace this person is in. An approval is held in the context of
   * the connection that asked, which is usually their personal one, not the
   * one the console is showing; listing only the shown one hid them (Dev2,
   * 2026-10-10: "i dont see anything"). Absent: the shown one alone.
   */
  workspaceIds?: readonly string[];
  /** The MCP endpoint the console already shows. */
  endpoint: string | null;
  /** False where there is no panel to show this in, or nothing to ask about. */
  enabled: boolean;
  /**
   * How long the workspaces other than the shown one wait for their first listing. Each needs a grant of its own, and a
   * person may mint only so many an hour, so a page that is opened and reloaded often asks for the shown one at once
   * and the rest when it has stayed open. Opening the Tex chat (`refresh`) asks for all of them at once.
   */
  othersAfterMs?: number;
}): ApprovalsView {
  const mint = useConsoleGrant();
  const route = options.endpoint === null ? null : approvalsEndpoint(options.endpoint);
  const workspaceId = options.workspaceId;
  const live = options.enabled && route !== null && workspaceId !== null;
  // The shown workspace first, then the rest, each once.
  const everyKey = workspaceId === null ? "" : [...new Set([workspaceId, ...(options.workspaceIds ?? [])])].join("\n");
  const every = useMemo(() => (everyKey === "" ? [] : everyKey.split("\n")), [everyKey]);
  /** Which workspace holds each listed approval, so its decision goes back to the same one. */
  const heldIn = useRef(new Map<string, string>());
  /** Whether the other workspaces are listed yet (`othersAfterMs`). */
  const othersDue = useRef(false);
  const [state, setState] = useState<State>(EMPTY);

  const epoch = useRef(0);
  const listing = useRef(0);
  const busy = useRef<string | null>(null);
  /**
   * Approvals this scope has settled. A listing asked for before a decision can
   * answer after it, and its copy is older than the decision: it must not put
   * the settled approval back on the list as if it were still waiting.
   */
  const settled = useRef(new Set<string>());

  /**
   * One request, with the grant. Returns `null` when no answer came back at
   * all — a mint refused, a network failure — which the callers read as
   * "unreachable". The reason is dropped for the same reason `useAgentEngine`
   * drops it: a thrown error here can carry a URL or a code for an operator.
   */
  const send = useCallback(
    async (method: "GET" | "POST", inWorkspace: string, body?: unknown): Promise<{ status: number; body: unknown } | null> => {
      if (route === null) return null;
      const grant = (refresh: GrantRefresh) =>
        mint({ workspaceId: inWorkspace as Id<"workspaces"> }, refresh).then((minted) => minted.accessToken);
      const request = (accessToken: string) =>
        fetch(route, {
          method,
          headers:
            body === undefined
              ? { Authorization: `Bearer ${accessToken}` }
              : { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
          body: body === undefined ? undefined : JSON.stringify(body),
        });
      const attempt = async (refresh: GrantRefresh) => {
        const token = await grant(refresh);
        const response = await request(token);
        // One re-mint, never a loop. See `useAgentEngine`.
        if (response.status === 401 || response.status === 403) {
          return request(await grant({ rejected: token }));
        }
        return response;
      };
      try {
        // A listing that got no answer (a tab waking from sleep) is asked once
        // more before it is shown as unreachable; a decision never is.
        const response = method === "GET" ? await readWithWakeRetry(attempt) : await attempt(false);
        let parsed: unknown = null;
        try {
          parsed = await response.json();
        } catch {
          parsed = null;
        }
        return { status: response.status, body: parsed };
      } catch {
        return null;
      }
    },
    [mint, route],
  );

  /** `quiet`: a background re-list, which leaves what is shown alone when no answer comes back. */
  const list = useCallback(async (quiet = false) => {
    const mark = epoch.current;
    const mine = ++listing.current;
    setState((s) => ({ ...s, loading: true }));
    const asked = othersDue.current ? every : every.slice(0, 1);
    const answers = await Promise.all(asked.map((id) => send("GET", id)));
    // A listing that a newer one has overtaken, or that belongs to a context
    // already left, is not what the screen should show.
    if (mark !== epoch.current || mine !== listing.current) return;
    const reads = answers.map((answer) =>
      answer === null
        ? { kind: "failed" as const, sentence: UNREACHABLE_SENTENCE }
        : readListing(answer.status, answer.body),
    );
    // One workspace that cannot be read leaves the others' approvals showing;
    // when none can, or when nothing was listed beside one that could not be, the listing failed.
    const items: Approval[] = [];
    const held = new Map<string, string>();
    let listed = false;
    reads.forEach((read, k) => {
      if (read.kind !== "listed") return;
      listed = true;
      for (const item of read.approvals) {
        if (held.has(item.id)) continue;
        held.set(item.id, asked[k]!);
        items.push(item);
      }
    });
    const failure = reads.find((read) => read.kind !== "listed");
    // Nothing listed while a workspace could not be read is not "nothing waiting":
    // that workspace may be the one holding it, and an empty list hides the tab.
    const shown = listed && !(failure !== undefined && items.length === 0);
    if (!shown && quiet) {
      setState((s) => ({ ...s, loading: false }));
      return;
    }
    heldIn.current = held;
    setState((s) =>
      shown
        ? {
            ...s,
            phase: "listed",
            loading: false,
            items: items
              .filter((item) => !settled.current.has(item.id))
              .sort((a, b) => b.createdAt - a.createdAt),
            error: null,
          }
        : {
            ...s,
            phase: "failed",
            loading: false,
            items: [],
            error: failure && failure.kind === "failed" ? failure.sentence : UNREACHABLE_SENTENCE,
          },
    );
  }, [send, every]);

  // The scope effect calls the latest `list` without re-running on every change
  // of the grant's identity, which would list again for no reason.
  const listRef = useRef(list);
  useEffect(() => {
    listRef.current = list;
  }, [list]);

  const othersAfterMs = options.othersAfterMs ?? 0;
  const scope = live ? `${everyKey}\n${route}` : null;
  useEffect(() => {
    epoch.current += 1;
    busy.current = null;
    settled.current = new Set();
    heldIn.current = new Map();
    setState(EMPTY);
    if (scope === null) {
      return () => {
        epoch.current += 1;
      };
    }
    othersDue.current = othersAfterMs === 0;
    void listRef.current();
    /*
      Asked again when somebody comes back to the app, and every minute while
      it is in view. The tab is drawn only when something is waiting, and
      pressing it was the only other refresh, so an approval raised after the
      console opened stayed invisible until a reload (2026-10-28: a connected
      AI's held calendar change never showed).
    */
    const again = () => void listRef.current(true);
    const stopReturn = onReturnToApp(again, ["focus", "visibilitychange"]);
    const timer = setInterval(() => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      again();
    }, RELIST_MS);
    return () => {
      epoch.current += 1;
      stopReturn();
      clearInterval(timer);
    };
  }, [scope]);

  // The other workspaces' turn: once the page has stayed open, or at once where it no longer waits.
  useEffect(() => {
    if (scope === null || othersDue.current) return;
    const timer = setTimeout(() => {
      othersDue.current = true;
      void listRef.current(true);
    }, othersAfterMs);
    return () => clearTimeout(timer);
  }, [scope, othersAfterMs]);

  const decide = useCallback(
    async (id: string, action: DecisionAction) => {
      if (busy.current !== null) return;
      busy.current = id;
      const mark = epoch.current;
      setState((s) => ({ ...s, busyId: id, notice: null }));
      const answer = await send("POST", heldIn.current.get(id) ?? workspaceId ?? "", decisionRequest(id, action));
      if (mark !== epoch.current) return;
      busy.current = null;
      const read =
        answer === null
          ? { kind: "failed" as const, sentence: UNREACHABLE_SENTENCE }
          : readDecision(answer.status, answer.body);
      if (read.kind === "decided" || read.kind === "gone") settled.current.add(id);
      if (read.kind === "decided") {
        const notice = decisionNotice(read.decision);
        const outcome = read.decision.status === "approved" ? "approved" : "declined";
        setState((s) => moveDecided(s, id, outcome, notice.text, notice));
      } else if (read.kind === "gone") {
        // Settled elsewhere or expired: it is no longer waiting, so it leaves.
        setState((s) => moveDecided(s, id, "gone", GONE_SENTENCE, { tone: "warn", text: GONE_SENTENCE }));
      } else {
        setState((s) => ({ ...s, busyId: null, notice: { tone: "warn", text: read.sentence } }));
      }
    },
    [send, workspaceId],
  );

  return useMemo<ApprovalsView>(
    () => ({
      available: live,
      phase: state.phase,
      loading: state.loading,
      items: state.items,
      decided: state.decided,
      error: state.error,
      busyId: state.busyId,
      notice: state.notice,
      refresh: () => {
        if (!live) return;
        othersDue.current = true;
        void listRef.current();
      },
      decide: (id, action) => {
        if (live) void decide(id, action);
      },
    }),
    [decide, live, state],
  );
}
