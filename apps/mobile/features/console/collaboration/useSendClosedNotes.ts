import { useEffect, useRef } from "react";
import { knownOffline } from "../../offline/reachability";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { gatewayOriginFrom } from "../../meetings/gateway";
import { currentEpoch } from "../../offline/epoch";
import { useReachability } from "../../offline/reachability";
import { maySend } from "../../offline/filed";
import { openStore } from "../../offline/store";
import { sendClosedNotes } from "./closedNotes";
import { collaborationTransport } from "./transport";
import { KEEP_EARLY_TYPING_FLAG } from "./earlyTyping";
import { useFlagOnceKnown } from "../../flags/useFlag";

/**
 * Once per reconnection, and on launch, send the typing closed shared notes
 * left on this device (`closedNotes.ts`). Mounted once, beside the background
 * drain of the other contexts' queues, and never two passes at once.
 */
export function useSendClosedNotes(endpoint: string | null): void {
  const reachability = useReachability();
  const mint = useConsoleGrant();
  const mintRef = useRef(mint);
  mintRef.current = mint;
  const keepEarlyTyping = useFlagOnceKnown(KEEP_EARLY_TYPING_FLAG) === true;
  const running = useRef(false);
  const again = useRef(false);
  const pass = useRef<(() => void) | null>(null);

  useEffect(() => {
    const origin = endpoint === null ? null : gatewayOriginFrom(endpoint);
    if (reachability === "offline" || origin === null) {
      pass.current = null;
      return;
    }
    pass.current = () => {
      running.current = true;
      const epoch = currentEpoch();
      const store = openStore();
      void sendClosedNotes(store, {
        transport: (workspaceId) =>
          collaborationTransport(origin, async (rejected) => {
            const grant = await mintRef.current({ workspaceId: workspaceId as never }, rejected === undefined ? false : { rejected });
            return grant.accessToken;
          }),
        mine: () => epoch === currentEpoch() && maySend(store),
        online: () => !knownOffline(),
        dropEarlyDraftOnRevoked: keepEarlyTyping,
      })
        .catch(() => {
          // Whatever was not sent stays in its record for the next reconnection.
        })
        .finally(() => {
          running.current = false;
          // The flag answered (or flipped) while this pass was out: run again with the answer now known.
          if (again.current) {
            again.current = false;
            pass.current?.();
          }
        });
    };
    if (running.current) {
      again.current = true;
      return () => {
        pass.current = null;
      };
    }
    pass.current();
    return () => {
      pass.current = null;
    };
  }, [endpoint, keepEarlyTyping, reachability]);
}
