import { useMemo, useSyncExternalStore } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import type { LocalNotes } from "@context/desktop-bridge";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { localNotesFor } from "./localNotesDoor";
import type { MacAsleep } from "./macAsleep";
import { relayedNotes, type RelayedNotes } from "./relayedNotes";

/**
 * The door to a workspace kept on a Mac, for its owner: the Mac app's own where it is, and the gateway's way to that
 * Mac everywhere else. `undefined` for a workspace in the cloud and for everybody but the owner.
 */
export function useLocalNotes(context: Pick<ConsoleContext, "id" | "hosting" | "role"> | null | undefined): LocalNotes | undefined {
  const mint = useConsoleGrant();
  const here = localNotesFor(context);
  const away = here === undefined && context?.hosting === "local" && context.role === "owner" ? context.id : null;
  const relayed = useMemo(() => away === null ? undefined : relayedNotes(
    MCP_ENDPOINT,
    async (refresh) => (await mint({ workspaceId: away as Id<"workspaces"> }, refresh)).accessToken,
    globalThis.fetch,
  ), [away, mint]);
  return here ?? relayed;
}

const never = () => () => {};
const awake = () => undefined;

/** Whether the Mac behind `door` was asleep when last asked. Never, for the Mac app's own door. */
export function useMacAsleep(door: LocalNotes | undefined): MacAsleep | undefined {
  const relayed = door !== undefined && "asleep" in door ? (door as RelayedNotes) : undefined;
  return useSyncExternalStore(relayed?.subscribe ?? never, relayed?.asleep ?? awake, awake);
}
