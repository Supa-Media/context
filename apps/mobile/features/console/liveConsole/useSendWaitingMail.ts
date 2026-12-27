import { useEffect, useRef } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { sameAccountCheck } from "../../offline/account";
import { anyMailWaiting, onMailOutbox, sendWaitingMail } from "../../offline/mailOutbox";
import { knownOffline, useReachability } from "../../offline/reachability";
import { askMailGatewayFor, mailNotesUrl } from "../mailPage/useMailNotes";

/** How soon what did not go is tried again, doubling to the longest. */
const AGAIN_MS = 15_000;
const LONGEST_MS = 5 * 60_000;

/** Loaded only when something is waiting, with the views it shares code with (`files/workspaceViews.ts`). */
const loadSender = async (): Promise<typeof import("../agentMail/live/mailSender").liveSender> =>
  process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
    ? (await import("../files/workspaceViews")).liveSender
    : // eslint-disable-next-line @typescript-eslint/no-require-imports
      (require("../agentMail/live/mailSender") as typeof import("../agentMail/live/mailSender")).liveSender;

/**
 * Sends mail written on Agent Mail while offline, whether or not that page is open: at launch, when the device is back
 * online, and as each is written. Mounted once, beside the other queues (`useOfflineUpkeep.ts`).
 */
export function useSendWaitingMail(endpoint: string | null): void {
  const offline = useReachability() === "offline";
  const mint = useConsoleGrant();
  const grant = useRef(mint);
  grant.current = mint;

  useEffect(() => {
    const url = endpoint === null ? null : mailNotesUrl(endpoint);
    if (offline || url === null) return;
    let stopped = false;
    let running = false;
    let asked = false;
    let wait = AGAIN_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const sameAccount = sameAccountCheck();
    const online = () => !stopped && !knownOffline();
    const pass = async (): Promise<void> => {
      if (stopped) return;
      if (running) {
        asked = true;
        return;
      }
      running = true;
      asked = false;
      clearTimeout(timer);
      let left = false;
      try {
        if (await anyMailWaiting()) {
          const sender = await loadSender();
          left = await sendWaitingMail(
            (workspaceId, me) => {
              const token = async (refresh: Parameters<typeof mint>[1]) => {
                sameAccount();
                const granted = await grant.current({ workspaceId: workspaceId as Id<"workspaces"> }, refresh);
                sameAccount();
                return granted.accessToken;
              };
              return sender((body) => askMailGatewayFor({ url, token, body }), me);
            },
            { online },
          );
        }
      } catch {
        left = true;
      }
      running = false;
      if (stopped) return;
      if (asked) return pass();
      if (!left) return void (wait = AGAIN_MS);
      timer = setTimeout(() => void pass(), wait);
      wait = Math.min(LONGEST_MS, wait * 2);
    };
    void pass();
    // One that went is no reason to look again; one just written, or asked for again, is.
    const off = onMailOutbox((sent) => void (sent === undefined && pass()));
    return () => {
      stopped = true;
      clearTimeout(timer);
      off();
    };
  }, [endpoint, offline]);
}
