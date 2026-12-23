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
  type TexText,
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
  /** What Tex asked in the person's own chat and still waits there; only where `ownWorkspaceId` is given. */
  texts: TexText[];
  /** The workspace that holds an approval, or null for one not known here. */
  heldIn: (id: string) => string | null;
  /** The last try for the person's own workspace did not answer; what it said before still shows. */
  ownFailed: boolean;
  /** What this console answered since it opened, kept until the scope changes. A re-list never drops it. */
  decided: DecidedApproval[];
  /** The sentence for a failed listing, `null` otherwise. */
  error: string | null;
  /** The approval a decision is in flight for. Its row is held until it settles. */
  busyId: string | null;
  /** What happened after the last decision, or `null`. */
  notice: { tone: "ok" | "warn"; text: string } | null;
  refresh: () => void;
  /** Ask again for what is listed now, and no further: no other workspace, no loading mark. */
  relist: () => void;
  decide: (id: string, action: DecisionAction) => void;
}

interface State {
  phase: ApprovalsView["phase"];
  loading: boolean;
  items: Approval[];
  texts: TexText[];
  ownFailed: boolean;
  decided: DecidedApproval[];
  error: string | null;
  busyId: string | null;
  notice: ApprovalsView["notice"];
}

/** How often an open console asks again, so an approval raised after it opened shows up. */
export const RELIST_MS = 60_000;

const EMPTY: State = { phase: "idle", loading: false, items: [], texts: [], ownFailed: false, decided: [], error: null, busyId: null, notice: null };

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
   * List the workspaces other than the shown one only once the Tex chat is opened (`refresh`). Each needs a grant of
   * its own, and a person may mint only so many an hour, so a page about one workspace asks for that one alone.
   */
  othersOnOpen?: boolean;
  /**
   * The person's own workspace, to read beside the shown one on the shown one's token (`GET /approvals?own=1`): most
   * approvals are held there, an email's always, and what Tex asked in their chat. For Agent Mail's Asks.
   */
  ownWorkspaceId?: string | null;
}): ApprovalsView {
  const mint = useConsoleGrant();
  const route = options.endpoint === null ? null : approvalsEndpoint(options.endpoint);
  const workspaceId = options.workspaceId;
  const live = options.enabled && route !== null && workspaceId !== null;
  // The shown workspace first, then the rest, each once.
  const everyKey = workspaceId === null ? "" : [...new Set([workspaceId, ...(options.workspaceIds ?? [])])].join("\n");
  const every = useMemo(() => (everyKey === "" ? [] : everyKey.split("\n")), [everyKey]);
  const ownId = options.ownWorkspaceId ?? null;
  /** What the own workspace last answered, kept while a later try does not. */
  const ownKept = useRef<Approval[]>([]);
  /** Which workspace holds each listed approval, so its decision goes back to the same one. */
  const heldIn = useRef(new Map<string, string>());
  /** Whether the other workspaces are listed yet (`othersOnOpen`). */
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
    async (method: "GET" | "POST", inWorkspace: string, body?: unknown, query = ""): Promise<{ status: number; body: unknown } | null> => {
      if (route === null) return null;
      const grant = (refresh: GrantRefresh) =>
        mint({ workspaceId: inWorkspace as Id<"workspaces"> }, refresh).then((minted) => minted.accessToken);
      const request = (accessToken: string) =>
        fetch(`${route}${query}`, {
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
    const answers = await Promise.all(asked.map((id, k) => send("GET", id, undefined, k === 0 && ownId !== null ? "?own=1" : "")));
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
    const beside = ownId !== null && reads[0]?.kind === "listed" ? reads[0].own : null;
    if (beside !== null) ownKept.current = beside.approvals;
    // Listed by itself as well, once the Tex chat is opened: then that answer is the one shown.
    const alone = reads.some((read, k) => read.kind === "listed" && asked[k] === ownId);
    if (ownId !== null && !alone) {
      for (const item of ownKept.current) {
        if (held.has(item.id)) continue;
        held.set(item.id, ownId);
        items.push(item);
      }
    }
    const failure = reads.find((read) => read.kind !== "listed");
    // Nothing listed while a workspace could not be read is not "nothing waiting":
    // that workspace may be the one holding it, and an empty list hides the tab.
    const shown = listed && !(failure !== undefined && items.length === 0);
    if (!shown && quiet) {
      setState((s) => ({ ...s, loading: false }));
      return;
    }
    // What was listed before keeps its workspace: an answered one still says where it was held.
    heldIn.current = new Map([...heldIn.current, ...held]);
    // One whose answer is on its way is already gone from the gateway's list, and stays here until that answer says how it ended.
    const answering = (s: State) => s.items.filter((item) => item.id === s.busyId);
    setState((s) =>
      shown
        ? {
            ...s,
            phase: "listed",
            loading: false,
            items: [...items, ...answering(s).filter((item) => !items.some((each) => each.id === item.id))]
              .filter((item) => !settled.current.has(item.id))
              .sort((a, b) => b.createdAt - a.createdAt),
            texts: beside === null ? s.texts : beside.texts,
            ownFailed: ownId !== null && beside === null,
            error: null,
          }
        : {
            ...s,
            phase: "failed",
            loading: false,
            items: answering(s),
            texts: [],
            error: failure && failure.kind === "failed" ? failure.sentence : UNREACHABLE_SENTENCE,
          },
    );
  }, [send, every, ownId]);

  // The scope effect calls the latest `list` without re-running on every change
  // of the grant's identity, which would list again for no reason.
  const listRef = useRef(list);
  const everyRef = useRef(everyKey);
  useEffect(() => {
    listRef.current = list;
    everyRef.current = everyKey;
  }, [list, everyKey]);

  const othersOnOpen = options.othersOnOpen === true;
  // Not the other workspaces: a yes to making one adds it to that list, and starting over would lose that yes's answer.
  const scope = live ? `${workspaceId}\n${route}\n${ownId ?? ""}` : null;
  /** The workspaces this scope last knew of, so only a change to them asks again. */
  const known = useRef(everyKey);
  useEffect(() => {
    epoch.current += 1;
    busy.current = null;
    settled.current = new Set();
    heldIn.current = new Map();
    ownKept.current = [];
    setState(EMPTY);
    if (scope === null) {
      return () => {
        epoch.current += 1;
      };
    }
    othersDue.current = !othersOnOpen;
    known.current = everyRef.current;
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

  // The other workspaces' turn, once this is no longer a page about one of them.
  useEffect(() => {
    if (scope === null || othersOnOpen || othersDue.current) return;
    othersDue.current = true;
    void listRef.current(true);
  }, [scope, othersOnOpen]);

  // A workspace joined or left. One held where the person no longer is goes at once; the rest stay as they are.
  useEffect(() => {
    if (scope === null || known.current === everyKey) return;
    known.current = everyKey;
    const still = new Set([...everyKey.split("\n"), ownId]);
    setState((s) => ({ ...s, items: s.items.filter((item) => item.id === s.busyId || still.has(heldIn.current.get(item.id) ?? null)) }));
    if (othersDue.current) void listRef.current(true);
  }, [scope, everyKey, ownId]);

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
      texts: state.texts,
      heldIn: (id) => heldIn.current.get(id) ?? null,
      ownFailed: state.ownFailed,
      decided: state.decided,
      error: state.error,
      busyId: state.busyId,
      notice: state.notice,
      refresh: () => {
        if (!live) return;
        othersDue.current = true;
        void listRef.current();
      },
      relist: () => {
        if (live) void listRef.current(true);
      },
      decide: (id, action) => {
        if (live) void decide(id, action);
      },
    }),
    [decide, live, state],
  );
}
