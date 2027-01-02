/**
 * Search the signed-in workspace list through Cloudflare. Each page is one
 * request for words and meaning together. A retry only asks the failed source.
 * Debounce, discard outdated answers and fall back to the device on timeout.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SearchDenied, WORKSPACE_LIMIT } from "./gatewaySearch";
import { useSearchGateway } from "./useSearchGateway";
import { raceTimeout } from "../storage/timeout";
import type { Reachability } from "../../offline/copy";
import type { DeviceSearchAnswer } from "../../offline/mirrorSearch";
import type { MirrorStatus } from "../../offline/mirrorStatus";
import {
  blendDeviceAnswers,
  deviceSearchPageNotice,
  type DeviceSearchContext,
  type DeviceSearchPageReason,
  type DeviceSourceAnswer,
} from "./deviceSearch";
import {
  MIN_QUERY,
  pageState,
  scopeIds,
  type BlendedAnswer,
  type BlendedResult,
  type PageState,
  type SearchableContext,
} from "./results";

/**
 * How long to wait for one page before saying we stopped waiting.
 *
 * Above the server's own per-source deadline plus the round trips around it, so
 * a page that is merely slow because one context is slow arrives as a partial
 * answer with a retry on it — which is something a person can act on — rather
 * than as a blanket failure, which is not.
 */
export const PAGE_TIMEOUT_MS = 15_000;

/** Long enough that typing a phrase does not fan out on its prefixes. */
const DEBOUNCE_MS = 300;

/**
 * How long a phone or desktop waits for the gateway before drawing its
 * own copy's answer in the meantime (the phone's copy answers first, owner,
 * 2026-11-09). Short enough that a person does not stare at a spinner while
 * the copy has the rows; long enough that a server answering in the usual
 * time never flickers the device's rows in and out.
 */
export const EARLY_DEVICE_MS = 400;

export interface BlendedSearchView {
  state: PageState;
  denied?: boolean;
  results: BlendedResult[];
  answer: BlendedAnswer | null;
  /**
   * Every context this page searches, and how each one is answered — the scope
   * picker's list and the upsell's, which are now the same list.
   */
  contexts: SearchableContext[];
  /** Whether another page exists. */
  hasMore: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  /** Ask one context again, on its own. */
  retry: (workspaceId: string) => void;
  retrying: string | null;
  /**
   * A sentence for above the results when they came from the device, or
   * `null` when the gateway answered. See `deviceSearchPageNotice`.
   */
  notice: string | null;
  /**
   * How long the newest answer took, in ms, from sending the search to its
   * answer arriving, as this device measured it — the time a person actually
   * waited, debounce excluded. `null` until something has answered. ⌘K draws
   * it as its timing pill (Dev2, 2026-10-09).
   */
  took: number | null;
}

/**
 * The copies on this device, as the page hands them in. The contexts come from
 * the console's own list, remembered on a cold start offline.
 */
export interface BlendedDeviceSearch {
  reachability: Reachability;
  contexts: readonly (DeviceSearchContext & { role: string })[];
  statuses: ReadonlyMap<string, MirrorStatus>;
  /** `null` — no mirror on this device at all. */
  search: (
    context: { workspaceId: string; role: string },
    query: string,
    /** Asked while it looks: a large copy takes a while, and the answer may not be wanted by then. */
    stale?: () => boolean,
  ) => Promise<DeviceSearchAnswer | null>;
}

export function useBlendedSearch(options: {
  query: string;
  /** Context slugs from the URL. Empty means every context in reach. */
  slugs: readonly string[];
  device?: BlendedDeviceSearch | null;
  currentSlug?: string | null;
  /** For readers without a local mirror. */
  contexts?: BlendedDeviceSearch["contexts"];
}): BlendedSearchView {
  const gateway = useSearchGateway(options.currentSlug);
  const { query } = options;
  /*
    The URL's slugs, by value. The route parses them afresh on every render
    (`searchFromQuery`), and the route now re-renders whenever the console's
    data or a mirror status ticks — a download in progress ticks often. Keyed
    on the array's identity, every one of those ticks would re-send the search:
    a fan-out across several buckets per progress update.
  */
  const slugKey = options.slugs.join(",");
  // eslint-disable-next-line react-hooks/exhaustive-deps -- by value, see above.
  const slugs = useMemo(() => options.slugs, [slugKey]);
  /*
    Through a ref, so a download's progress ticking the statuses does not
    re-send the query; whether the device is offline is a dependency, so going
    offline over a failed page answers it from the device.
  */
  const deviceRef = useRef(options.device ?? null);
  deviceRef.current = options.device ?? null;
  const gatewayRef = useRef(gateway);
  gatewayRef.current = gateway;
  const offline = options.device?.reachability === "offline";

  // Reuse the console's membership list. It supplies names for the picker,
  // never permission to read. The gateway authorizes each page independently.
  const workspaces = options.contexts ?? options.device?.contexts;
  const contexts = useMemo<SearchableContext[]>(() =>
    (workspaces ?? []).map(({ workspaceId, slug, displayName, role }) => ({
      workspaceId, slug, displayName, owner: role === "owner",
      search: "unknown", fastSearch: "unavailable",
    })), [workspaces]);

  const [answer, setAnswer] = useState<BlendedAnswer | null>(null);
  const [results, setResults] = useState<BlendedResult[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [failed, setFailed] = useState(false);
  const [denied, setDenied] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [took, setTook] = useState<number | null>(null);

  /**
   * The question the newest request was for.
   *
   * A string rather than the query alone, because the scope is half the
   * question: switching a chip while a request is in flight must drop that
   * request's answer exactly as retyping does.
   */
  const asked = useRef("");

  /**
   * Which "load more" and which retry are the newest, so a superseded one can
   * put its own flag down.
   *
   * The staleness guard below is about **data**: an answer for a question
   * nobody is asking any more must not reach the list. The flag is a different
   * thing — it is what disables the button while a request is out — and
   * clearing it behind the same guard is how a page ends up with a "Loading…"
   * that never becomes "Load more" again: change the query while a page is in
   * flight and the settle returns early, `loadingMore` stays true forever, and
   * `loadMore` refuses every later press. Same shape, same permanence, for
   * `retrying` and the retry button. So the flag is cleared whenever this
   * request is still the newest of its kind, whatever question it was for, and
   * only the data is held to the question.
   */
  const newestPage = useRef(0);
  const newestRetry = useRef(0);
  const refuse = useCallback(() => {
    newestPage.current += 1;
    newestRetry.current += 1;
    setLoading(false);
    setLoadingMore(false);
    setRetrying(null);
    setNotice(null);
    setResults([]);
    setAnswer(null);
    setFailed(true);
    setDenied(true);
  }, []);
  const scope = useMemo(() => scopeIds(slugs, contexts), [slugs, contexts]);
  const question = JSON.stringify([query.trim(), slugs, workspaces?.map(({ workspaceId, slug, role }) => [workspaceId, slug, role]), offline]);

  // Never widen an expired workspace filter to all workspaces. Include grant
  // acquisition in the deadline, even when fetch itself has not started.
  const ask = useCallback(
    async (args: { query: string; contexts?: string[]; cursor?: string }) => {
      const selected = args.contexts
        ? contexts.filter((context) => args.contexts?.includes(context.workspaceId))
        : contexts;
      return await raceTimeout(
        (async (): Promise<BlendedAnswer> => {
          if (selected.length === 0) {
            return { results: [], sources: [], cursor: null, searchableCount: contexts.length, matchCount: 0, matchCountIsFloor: false };
          }
          const page = await gatewayRef.current(args.query, selected, args.cursor);
          if (!page) throw new Error("Search unavailable");
          const failedSources = new Set(page.sources.filter(source => source.state === "failed").map(source => source.workspaceId));
          return {
            ...page, searchableCount: contexts.length,
            results: page.results.filter(row => !failedSources.has(row.workspaceId)),
          };
        })(),
        {
          ms: PAGE_TIMEOUT_MS,
          schedule: (fn, ms) => setTimeout(fn, ms),
          cancel: (handle) => clearTimeout(handle),
        },
      );
    },
    [contexts],
  );

  useEffect(() => {
    const trimmed = query.trim();
    setDenied(false);
    if (trimmed.length < MIN_QUERY) {
      asked.current = question;
      setResults([]);
      setLoading(false);
      setFailed(false);
      setNotice(null);
      // The answer is kept only for `searchableCount`:
      // it is what lets an emptied field still say "nothing to search"
      // instead of falling back to "type something" for somebody who cannot.
      return;
    }

    // Claimed now, not when the debounce fires, so an answer to the previous
    // question that lands during the debounce is dropped rather than drawn.
    if (asked.current !== question) {
      // A page cursor and its rows belong to one query and membership list.
      setAnswer(null);
      setResults([]);
      setNotice(null);
    }
    asked.current = question;
    setLoading(true);
    setFailed(false);

    let sentAt = Date.now();
    /*
      The early device answer and the server's answer race for the page. The
      server's, once it has answered or given up, always wins: `serverAnswered`
      says so to an early answer still reading the copies when it lands, and
      `earlyTimer` is what lets an answer inside 400 ms never draw the copy.
    */
    let serverAnswered = false;
    let earlyTimer: ReturnType<typeof setTimeout> | null = null;
    const clearEarly = () => {
      if (earlyTimer === null) return;
      clearTimeout(earlyTimer);
      earlyTimer = null;
    };
    const fromDevice = async (local: BlendedDeviceSearch, reason: DeviceSearchPageReason) => {
      const inScope =
        slugs.length === 0
          ? local.contexts
          : local.contexts.filter((context) => slugs.includes(context.slug));
      const answers: DeviceSourceAnswer[] = await Promise.all(
        inScope.map(async (context) => {
          let found: DeviceSearchAnswer | null;
          try {
            found = await local.search(context, trimmed, () => asked.current !== question || (reason === "early" && serverAnswered));
          } catch {
            found = null;
          }
          return {
            context: {
              workspaceId: context.workspaceId,
              slug: context.slug,
              displayName: context.displayName,
            },
            answer: found,
            status: local.statuses.get(context.workspaceId),
          };
        }),
      );
      if (asked.current !== question) return;
      const noCopy = answers.length > 0 && answers.every((each) => each.answer === null);
      if (reason === "early") {
        // Nothing on the device to show yet: the spinner stays until the
        // server answers, which is what a browser with no copy gets anyway.
        if (serverAnswered || noCopy || answers.length === 0) return;
      } else {
        setLoading(false);
        if (noCopy && reason === "unreachable") {
          // Nothing to fall back on: the request failed, and that is the page.
          setResults([]);
          setFailed(true);
          return;
        }
      }
      const blended = blendDeviceAnswers(answers);
      if (reason !== "early") setTook(Date.now() - sentAt);
      setAnswer(blended);
      setResults(blended.results);
      setNotice(reason === "early" ? null : deviceSearchPageNotice(reason, answers));
    };

    const timer = setTimeout(() => {
      void (async () => {
        const local = deviceRef.current;
        sentAt = Date.now();
        if (offline && local !== null) {
          await fromDevice(local, "offline");
          return;
        }
        if (local !== null) {
          earlyTimer = setTimeout(() => {
            earlyTimer = null;
            void fromDevice(local, "early");
          }, EARLY_DEVICE_MS);
        }
        const settled = await ask({ query: trimmed, ...(slugs.length > 0 ? { contexts: scope } : {}) });
        if (asked.current !== question) return;
        serverAnswered = true;
        clearEarly();
        if (settled.kind === "value") {
          setTook(Date.now() - sentAt);
          setLoading(false);
          setNotice(null);
          setAnswer(settled.value);
          setResults(settled.value.results);
          return;
        }
        if (settled.kind === "failed" && settled.error instanceof SearchDenied) {
          refuse();
          return;
        }
        if (local !== null) {
          await fromDevice(local, "unreachable");
          return;
        }
        setLoading(false);
        // A timeout and a rejection land together on purpose: both mean this
        // page has no answer, and what a person does about either is the same
        // — try again. The rows already on screen belong to a different
        // question, so they go.
        setResults([]);
        setFailed(true);
      })();
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      clearEarly();
    };
  }, [ask, query, question, scope, slugs, offline, contexts, refuse]);

  const loadMore = useCallback(() => {
    const cursor = answer?.cursor;
    if (typeof cursor !== "string" || loadingMore || retrying !== null || query.trim().length < MIN_QUERY) return;
    const forQuestion = question;
    const token = newestPage.current + 1;
    newestPage.current = token;
    setLoadingMore(true);
    void (async () => {
      const settled = await ask({
        query: query.trim(),
        ...(slugs.length > 0 ? { contexts: scope } : {}),
        cursor,
      });
      // The button goes back up unless a newer press already owns it.
      if (newestPage.current !== token) return;
      setLoadingMore(false);
      // The question may have changed while the page was in flight, and an
      // appended page from the previous query would be indistinguishable from
      // a result once it is in the list.
      if (asked.current !== forQuestion) return;
      if (settled.kind === "failed" && settled.error instanceof SearchDenied) return refuse();
      if (settled.kind !== "value") return;
      // An offset is re-evaluated against today's rankings and permissions.
      // A changing list can return the same note twice across the boundary.
      setResults((current) => {
        const failedSources = new Set(settled.value.sources.filter(source => source.state === "failed").map(source => source.workspaceId));
        const allowed = current.filter(row => !failedSources.has(row.workspaceId));
        const seen = new Set(allowed.map((row) => row.workspaceId + "/" + row.path));
        return [...allowed, ...settled.value.results.filter((row) => !seen.has(row.workspaceId + "/" + row.path))];
      });
      setAnswer(settled.value);
    })();
  }, [answer?.cursor, ask, loadingMore, retrying, query, question, scope, slugs, refuse]);

  // Rerun the selected question so ranking, counts and cursor agree. A
  // workspace beyond the request limit can only be retried separately.
  const retry = useCallback(
    (workspaceId: string) => {
      if (retrying !== null || loadingMore) return;
      const ids = slugs.length ? scope : contexts.map(context => context.workspaceId);
      const index = ids.indexOf(workspaceId);
      if (index < 0) return;
      const overflow = index >= WORKSPACE_LIMIT;
      const forQuestion = question;
      const token = newestRetry.current + 1;
      newestRetry.current = token;
      setRetrying(workspaceId);
      void (async () => {
        const settled = await ask({
          query: query.trim(),
          contexts: overflow ? [workspaceId] : ids,
        });
        if (newestRetry.current !== token) return;
        setRetrying(null);
        if (asked.current !== forQuestion) return;
        if (settled.kind === "failed" && settled.error instanceof SearchDenied) {
          if (!overflow) return refuse();
          newestPage.current += 1;
          setLoadingMore(false);
          setResults(current => current.filter(row => row.workspaceId !== workspaceId));
          setAnswer(current => current === null ? null : {
            ...current,
            results: current.results.filter(row => row.workspaceId !== workspaceId),
            sources: current.sources.map(source => source.workspaceId !== workspaceId ? source :
              { ...source, state: "failed", matchCount: 0 }),
          });
          return;
        }
        if (settled.kind !== "value") return;
        const fresh = settled.value;
        if (!overflow) {
          setResults(fresh.results);
          setAnswer(fresh);
          return;
        }
        setResults((current) => [
          ...current.filter((row) => row.workspaceId !== workspaceId),
          ...fresh.results,
        ]);
        setAnswer((current) =>
          current === null
            ? fresh
            : {
                ...current,
                matchCount: current.matchCount + fresh.matchCount -
                  (current.sources.find(source => source.workspaceId === workspaceId)?.matchCount ?? 0),
                results: [...current.results.filter(row => row.workspaceId !== workspaceId), ...fresh.results],
                sources: current.sources.map((source) =>
                  source.workspaceId === workspaceId
                    ? (fresh.sources[0] ?? source)
                    : source,
                ),
              },
        );
      })();
    },
    [ask, query, question, retrying, slugs, scope, contexts, loadingMore, refuse],
  );

  const state = pageState({
    query,
    loading,
    failed,
    answer,
    selected: scope.length,
  });

  return useMemo(
    () => ({
      state,
      denied,
      results,
      answer,
      contexts,
      hasMore: typeof answer?.cursor === "string",
      loadingMore,
      loadMore,
      retry,
      retrying,
      notice,
      took,
    }),
    [state, denied, results, answer, contexts, loadingMore, loadMore, retry, retrying, notice, took],
  );
}
