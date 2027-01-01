/**
 * The triage desk as `texDashboard.triageNow` answers it, from the pinned context's workspace object. An action cannot
 * be subscribed to, so it is asked when the page opens and once a minute while it stays open. An ask that fails leaves
 * what is on screen, or says the desk could not be read when there is nothing there yet.
 */

import { useEffect, useRef, useState } from "react";
import { useAction } from "convex/react";
import { api } from "@context/convex/_generated/api";
import type { TexTriage } from "./insights";

/** How often the desk is read again while the page stays open. */
export const DESK_REFRESH_MS = 60_000;

const NOT_ANSWERED: TexTriage = { available: false, reason: "not_answered" };

export function useTriageDesk(enabled: boolean): TexTriage | undefined {
  // Held in a ref so the request follows the clock, not the identity of the function handed back.
  const ask = useRef(useAction(api.functions.texDashboard.triageNow));
  const [fresh, setFresh] = useState<TexTriage | undefined>(undefined);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const timer = setInterval(() => setTick((now) => now + 1), DESK_REFRESH_MS);
    return () => clearInterval(timer);
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    ask.current({})
      .catch((): TexTriage => NOT_ANSWERED)
      .then((desk) => {
        if (current) setFresh((shown) => (!desk.available && desk.reason === "not_answered" && shown?.available ? shown : desk));
      });
    return () => {
      current = false;
    };
  }, [enabled, tick]);

  return enabled ? fresh : undefined;
}
