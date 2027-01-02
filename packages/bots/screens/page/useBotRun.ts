/**
 * One bot's run, as its panel draws it: the gateway's status, read when the panel opens and every minute after, and
 * what Raise and a new key change in it at once. Undefined while it is read (draw nothing yet), null when it couldn't
 * be (draw nothing new either: an absence is a claim).
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import type { BotRunIO } from "@context/bots/host/server";
import type { RunKey, RunStatus } from "./runSetup";

const EVERY_MS = 60_000;
/** How long "Next run starts fresh · Undo" stays (the Undo line's 8 seconds, UI guide section 6). */
export const UNDO_MS = 8_000;

/**
 * "Start fresh next run": `no`, `pending` while its Undo line shows, `done` once the gateway dropped the kept
 * workspace. Dropping it cannot be taken back, so the ask goes when the Undo line ends (or the panel closes), and
 * Undo before then means it never went.
 */
export type Fresh = "no" | "pending" | "done";

export interface BotRun {
  readonly status: RunStatus | null | undefined;
  raise(): Promise<string | null>;
  /** Reads the status again now, after something changed what the bot waits for. */
  refresh(): void;
  /** Lays a newly sealed key over the status, so Keys says it at once. */
  sealed(key: RunKey): void;
  readonly fresh: Fresh;
  /** Why the last Start fresh didn't go, or null. */
  readonly freshProblem: string | null;
  startFresh(): void;
  undoFresh(): void;
}

export function useBotRun(io: BotRunIO | undefined, bot: string, everyMs: number = EVERY_MS): BotRun {
  const [status, setStatus] = useState<RunStatus | null | undefined>(undefined);
  const [asked, setAsked] = useState(0);
  const refresh = useCallback(() => setAsked((n) => n + 1), []);
  useEffect(() => {
    if (io === undefined) return;
    let live = true;
    let reading = false;
    let last = 0;
    const read = () => {
      reading = true;
      last = Date.now();
      void io.status(bot).then((next) => live && setStatus(next)).finally(() => {
        reading = false;
      });
    };
    // Not while nobody looks at the page, nor while the last one is still out or waiting its turn (`fewAtOnce.ts`).
    const again = () => {
      if (reading || AppState.currentState === "background" || AppState.currentState === "inactive") return;
      read();
    };
    read();
    const timer = setInterval(again, everyMs);
    // Back on a page left for longer than that, what it shows is old: read it now.
    const back = AppState.addEventListener("change", () => {
      if (Date.now() - last >= everyMs) again();
    });
    return () => {
      live = false;
      clearInterval(timer);
      back.remove();
    };
  }, [io, bot, everyMs, asked]);
  const raise = useCallback(async () => {
    if (io === undefined) return null;
    const answer = await io.raise(bot);
    if ("error" in answer) return answer.error;
    setStatus((was) => (was?.on === true ? { ...was, run: { ...was.run, raisedUsd: answer.raisedUsd, state: was.run.state === "paused" ? "idle" : was.run.state } } : was));
    return null;
  }, [io, bot]);
  const sealed = useCallback((key: RunKey) => setStatus((was) => (was?.on === true ? { ...was, key } : was)), []);

  const [fresh, setFresh] = useState<Fresh>("no");
  const [freshProblem, setFreshProblem] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mounted = useRef(true);
  const send = useCallback(async () => {
    timer.current = null;
    if (io === undefined) return;
    const answer = await io.reset(bot);
    if (!mounted.current) return;
    if ("error" in answer) {
      setFresh("no");
      setFreshProblem(answer.error);
      return;
    }
    setFresh("done");
    setStatus((was) => (was?.on === true ? { ...was, run: { ...was.run, workspace: { kept: false, at: null } } } : was));
  }, [io, bot]);
  const startFresh = useCallback(() => {
    if (io === undefined || timer.current !== null) return;
    setFreshProblem(null);
    setFresh("pending");
    timer.current = setTimeout(() => void send(), UNDO_MS);
  }, [io, send]);
  const undoFresh = useCallback(() => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    setFresh("no");
  }, []);
  // Closing the panel inside the Undo window keeps what was asked: the ask goes now.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current === null) return;
      clearTimeout(timer.current);
      void send();
    };
  }, [send]);
  return { status, raise, refresh, sealed, fresh, freshProblem, startFresh, undoFresh };
}
