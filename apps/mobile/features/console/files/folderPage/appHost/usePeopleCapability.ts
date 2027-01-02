/** Who holds each position, lent to an app that draws the org chart's positions: people by their handles, bots by their names. */

import type { ChartPosition, Holder, PeopleCapability } from "@context/sdk/folder";
import { useMemo, useSyncExternalStore } from "react";
import { botIdentityFor, botsVersion, subscribeBots } from "../../../faces/botIdentity";
import { HolderFace } from "../../../appDoors/organization/people";
import { personWords } from "../../../../approvals/chart/people";
import { usePeopleNames } from "../../../../approvals/chart/usePeopleNames";

export function usePeopleCapability(): PeopleCapability {
  const people = usePeopleNames();
  const bots = useSyncExternalStore(subscribeBots, botsVersion, botsVersion);
  return useMemo(() => {
    const holderOf = (position: ChartPosition): Holder | null => {
      const actor = position.actor?.trim();
      if (!actor) return null;
      const human = position.kind === "human";
      return { id: actor, kind: human ? "human" : "bot", name: human ? personWords(actor, people) : (botIdentityFor(actor)?.name ?? actor) };
    };
    return { holderOf, isName: (word) => botIdentityFor(word) !== undefined, Face: HolderFace };
    // `bots` is the bots' names, read by `botIdentityFor`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [people, bots]);
}
