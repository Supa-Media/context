/**
 * One bot's work list, read when its Activity opens and again while it is open, and what a person does to an item.
 * `none` is a gateway with no work list to give, and the page then draws the activity it draws today.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import type { WorkAct, WorkItem } from "./botWork";
import type { BotRunIO } from "@context/bots/host/server";

const EVERY_MS = 20_000;

export type BotWork = { readonly state: "loading" } | { readonly state: "none" } | { readonly state: "failed"; readonly why: string } | { readonly state: "ready"; readonly items: readonly WorkItem[] };

export function useBotWork(io: BotRunIO | undefined, bot: string, everyMs: number = EVERY_MS) {
  const read = io?.work;
  const send = io?.workAct;
  const [work, setWork] = useState<BotWork>({ state: "loading" });
  const live = useRef(true);
  // Only the newest read is kept: a slow one from before an action must not put the old list back.
  const asked = useRef(0);
  const reload = useCallback(async () => {
    if (read === undefined) return setWork({ state: "none" });
    const mine = ++asked.current;
    const answer = await read(bot);
    if (!live.current || mine !== asked.current) return;
    if (answer === null) setWork({ state: "none" });
    else if ("error" in answer) setWork((was) => (was.state === "ready" ? was : { state: "failed", why: answer.error }));
    else setWork({ state: "ready", items: answer.items });
  }, [read, bot]);
  useEffect(() => {
    live.current = true;
    void reload();
    const timer = setInterval(() => void reload(), everyMs);
    return () => {
      live.current = false;
      clearInterval(timer);
    };
  }, [reload, everyMs]);
  /** Answers why it didn't happen, or null once the list is read again. */
  const act = useCallback(
    async (id: string, what: WorkAct): Promise<string | null> => {
      if (send === undefined) return "This can't be changed here.";
      const answer = await send(bot, id, what);
      if ("error" in answer) return answer.error;
      await reload();
      return null;
    },
    [send, bot, reload],
  );
  return { work, act, reload };
}
