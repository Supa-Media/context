/**
 * Loads the open workspace's chart into the seat directory (`positionNames.ts`), so Agent Mail, its Owed tab and its
 * threads say "Product lead (Steve Jobs)" where the mail says `role:pos-20`. The same `project_authority { action:
 * "chart" }` read the Org chart page makes; a workspace without one keeps "Position 20", never an error on screen.
 */

import { useEffect, useRef } from "react";
import { usePeopleNames } from "../../organization/page/peopleNames";
import { positionsFrom } from "../../organization/page/useOrgChart";
import { nameOf } from "./model";
import { positionLabels, seatDetails, setPositionNames } from "./positionNames";
import type { OwedAsk } from "./useOwed";

export function usePositionNames(ask: OwedAsk | null): void {
  const people = usePeopleNames();
  const asked = useRef<OwedAsk | null>(null);
  useEffect(() => {
    // Another workspace's seats are other seats: drop them before its own arrive. New members keep what is shown.
    if (asked.current !== ask) setPositionNames(new Map());
    asked.current = ask;
    if (ask === null) return;
    let live = true;
    ask({ action: "chart" })
      .then((body) => {
        const read = positionsFrom(body);
        if (live && read !== null) setPositionNames(positionLabels(read.positions, people, nameOf), seatDetails(read.positions, people, nameOf));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ask, people]);
}
