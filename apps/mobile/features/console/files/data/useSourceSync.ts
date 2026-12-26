/**
 * The Fetch from a URL sources' sync states, asked of the gateway once for every url source the page lists
 * (`dataSync.ts`), and the arm that Connect a source and Sync now call. An arm's answer is the run it made, so the
 * page says "Synced just now" or why the address was refused as soon as the person presses it.
 *
 * Until the gateway answers, a source says "Checking the last sync", never "Not synced yet". After three failed tries
 * in a row, or `CHECK_WAIT_MS` with no answer at all, it says "Couldn't check the last sync" while the rest of the
 * tries go on. Where it can't be asked (no workspace or slug, a demo, or no gateway address) it says so at once and
 * offers no Sync now; a self-hosted gateway without the sync binding refuses every ask (501), so it ends there too.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { useOptionalConsoleData } from "../../ConsoleDataContext";
import { selectedContext } from "../../types";
import { MCP_ENDPOINT } from "../../placeholderData";
import { Platform } from "react-native";
import { callDataSync, dataSyncUrl, syncStateOf, type DataSyncAnswer, type DataSyncBody, type SourceSync } from "./dataSync";
import { githubCalls, type GithubCalls } from "./githubSync";
import { shopifyCalls, type ShopifyCalls } from "./shopifySync";
import type { DataSource } from "./sources";
import { SYNCED, type SyncState } from "./words";

export interface SourceSyncs {
  /** The state of the source in `folder`, when it is one the sync keeps: `known: false` until the sync has answered. */
  readonly syncOf: (folder: string) => SyncState | undefined;
  /** Arm a url source by its about.md and run it now: null once armed, or the sentence saying why not. Absent for who may not. */
  readonly arm?: (aboutPath: string) => Promise<string | null>;
  /** An owner's Connect of an app source (Stripe, Cloudflare, Shopify, PostHog) with its read-only key, run now. Absent for anyone else. */
  readonly connect?: (aboutPath: string, key: string, account?: string, client?: string) => Promise<string | null>;
  /** An owner's Disconnect: the app's key forgotten and its sources stopped. Absent for anyone else. */
  readonly disconnect?: (app: string) => Promise<string | null>;
  /** An owner's GitHub install and repository pick (`githubSync.ts`), on the web only. Absent for anyone else. */
  readonly github?: GithubCalls;
  /** An owner's one-click Shopify approval (`shopifySync.ts`), on the web only. Absent for anyone else. */
  readonly shopify?: ShopifyCalls;
  /** Ask again how the sources' last runs went: after GitHub finished in another window. */
  readonly refresh: () => void;
}

/**
 * How long to wait before asking the status again, one entry per retry: a status ask that failed, or a first run
 * the gateway has started in the background and not finished. At most this many retries; then the page says what
 * it last knew, and a refresh starts the schedule again.
 */
export const STATUS_RETRY_MS = [5_000, 15_000, 30_000, 60_000, 120_000] as const;

/** Failed status asks in a row before the page says it couldn't check: about 20 seconds in, when each fails at once. */
export const FAILED_TRIES = 3;

/** How long the page says it is checking when no ask has come back at all: one held up offline never fails. */
export const CHECK_WAIT_MS = 30_000;

/** The delay before the next status ask after `answer`, the `tries`th retry so far; null when none is due. */
export function nextStatusRetry(answer: DataSyncAnswer, tries: number): number | null {
  if (tries >= STATUS_RETRY_MS.length) return null;
  const waiting = !answer.ok || answer.sources.some((one) => one.armed && one.last === null);
  return waiting ? STATUS_RETRY_MS[tries]! : null;
}

export function useSourceSyncs(sources: readonly DataSource[]): SourceSyncs {
  const data = useOptionalConsoleData();
  const current = data === null ? null : selectedContext(data);
  const mint = useConsoleGrant();
  const url = current === null || data?.demo === true ? null : dataSyncUrl(MCP_ENDPOINT, current.slug);
  const mayArm = url !== null && (current?.role === "owner" || current?.role === "editor");
  const mayConnect = url !== null && current?.role === "owner";
  const workspaceId = current?.id ?? null;
  const [states, setStates] = useState<ReadonlyMap<string, SourceSync>>(new Map());

  const ask = useCallback(
    async (body: DataSyncBody) => {
      if (url === null || workspaceId === null) return { ok: false as const, said: "This workspace can't sync sources here." };
      return await callDataSync({
        url,
        workspaceId,
        body,
        token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
      });
    },
    [url, workspaceId, mint],
  );

  const [asked, setAsked] = useState(0);
  // Retries of the status ask since the last refresh, or since the paths or the address changed; and the timer for the next.
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Failed asks in a row, and whether that (or the wait) is long enough to say so. Asking goes on either way.
  const failures = useRef(0);
  const [gaveUp, setGaveUp] = useState(false);
  const github = useMemo(
    () =>
      url === null || workspaceId === null || current?.role !== "owner" || Platform.OS !== "web"
        ? undefined
        : githubCalls({ url, workspaceId, token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken }),
    [url, workspaceId, current?.role, mint],
  );
  const shopify = useMemo(
    () =>
      url === null || workspaceId === null || current?.role !== "owner" || Platform.OS !== "web"
        ? undefined
        : shopifyCalls({ url, workspaceId, token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken }),
    [url, workspaceId, current?.role, mint],
  );

  const fetched = useMemo(() => sources.filter((source) => SYNCED.has(source.kind) && source.about !== null).map((source) => source.aboutPath), [sources]);
  const key = fetched.join("\n");
  const [round, setRound] = useState(0);
  // A new list of paths or address, or a refresh, starts the retries again, and the wait for an answer.
  useEffect(() => {
    retries.current = 0;
    failures.current = 0;
    setGaveUp(false);
    if (key === "" || url === null) return;
    const timer = setTimeout(() => setGaveUp(true), CHECK_WAIT_MS);
    return () => clearTimeout(timer);
  }, [key, url, round]);
  useEffect(() => {
    if (fetched.length === 0 || url === null) return;
    let live = true;
    void ask({ op: "status", about: fetched }).then((answer) => {
      if (!live) return;
      failures.current = answer.ok ? 0 : failures.current + 1;
      if (failures.current >= FAILED_TRIES) setGaveUp(true);
      if (answer.ok) {
        setStates((held) => {
          const next = new Map(held);
          for (const path of fetched) if (!answer.sources.some((one) => one.about === path)) next.set(path, { about: path, armed: false, last: null });
          for (const one of answer.sources) next.set(one.about, one);
          return next;
        });
      }
      // A failed ask, or a first run still going in the background, is asked again on the schedule.
      const delay = nextStatusRetry(answer, retries.current);
      if (delay === null) return;
      retries.current += 1;
      retryTimer.current = setTimeout(() => setAsked((n) => n + 1), delay);
    });
    return () => {
      live = false;
      if (retryTimer.current !== null) clearTimeout(retryTimer.current);
      retryTimer.current = null;
    };
    // `key` stands for the list of paths, so a new array with the same paths asks nothing again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, url, ask, asked]);

  const arm = useCallback(
    async (aboutPath: string): Promise<string | null> => {
      const answer = await ask({ op: "arm", about: aboutPath });
      if (!answer.ok) return answer.said;
      setStates((held) => {
        const next = new Map(held);
        for (const one of answer.sources) next.set(one.about, one);
        return next;
      });
      return null;
    },
    [ask],
  );

  const refresh = useCallback(() => {
    setRound((n) => n + 1);
    setAsked((n) => n + 1);
  }, []);

  const byFolder = useMemo(() => {
    const out = new Map<string, SyncState>();
    for (const source of sources) {
      if (!SYNCED.has(source.kind)) continue;
      const held = states.get(source.aboutPath);
      out.set(source.folder, held !== undefined ? syncStateOf(held) : url === null || workspaceId === null || gaveUp ? { known: false, unchecked: true } : { known: false });
    }
    return out;
  }, [sources, states, url, workspaceId, gaveUp]);

  const connect = useCallback(
    async (aboutPath: string, key: string, account?: string, client?: string): Promise<string | null> => {
      const answer = await ask({ op: "connect", about: aboutPath, key, ...(account === undefined ? {} : { account }), ...(client === undefined ? {} : { client }) });
      if (!answer.ok) return answer.said;
      setStates((held) => {
        const next = new Map(held);
        for (const one of answer.sources) next.set(one.about, one);
        return next;
      });
      return null;
    },
    [ask],
  );

  const disconnect = useCallback(
    async (app: string): Promise<string | null> => {
      const answer = await ask({ op: "disconnect", app });
      if (!answer.ok) return answer.said;
      // Its sources read again as stopped.
      setStates((held) => {
        const next = new Map(held);
        for (const source of sources) {
          if (source.kind !== app) continue;
          next.set(source.aboutPath, { about: source.aboutPath, armed: false, last: { at: Date.now(), outcome: "stopped", said: "Disconnected. An owner can connect it again here." } });
        }
        return next;
      });
      return null;
    },
    [ask, sources],
  );

  return {
    syncOf: (folder) => byFolder.get(folder),
    ...(mayArm ? { arm } : {}),
    ...(mayConnect ? { connect, disconnect } : {}),
    ...(github === undefined ? {} : { github }),
    ...(shopify === undefined ? {} : { shopify }),
    refresh,
  };
}
