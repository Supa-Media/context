/**
 * One bot's run, as its panel draws it: the gateway's status, read when the panel opens and every minute after, and
 * what Raise and a new key change in it at once. Undefined while it is read (draw nothing yet), null when it couldn't
 * be (draw nothing new either: an absence is a claim).
 */

import { useCallback, useEffect, useState } from "react";
import type { BotRunIO } from "./useBotRunIO";
import type { RunKey, RunStatus } from "./runSetup";

const EVERY_MS = 60_000;

export interface BotRun {
  readonly status: RunStatus | null | undefined;
  raise(): Promise<string | null>;
  /** Lays a newly sealed key over the status, so Keys says it at once. */
  sealed(key: RunKey): void;
}

export function useBotRun(io: BotRunIO | undefined, bot: string): BotRun {
  const [status, setStatus] = useState<RunStatus | null | undefined>(undefined);
  useEffect(() => {
    if (io === undefined) return;
    let live = true;
    const read = () => void io.status(bot).then((next) => live && setStatus(next));
    read();
    const timer = setInterval(read, EVERY_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [io, bot]);
  const raise = useCallback(async () => {
    if (io === undefined) return null;
    const answer = await io.raise(bot);
    if ("error" in answer) return answer.error;
    setStatus((was) => (was?.on === true ? { ...was, run: { ...was.run, raisedUsd: answer.raisedUsd, state: was.run.state === "paused" ? "idle" : was.run.state } } : was));
    return null;
  }, [io, bot]);
  const sealed = useCallback((key: RunKey) => setStatus((was) => (was?.on === true ? { ...was, key } : was)), []);
  return { status, raise, sealed };
}
