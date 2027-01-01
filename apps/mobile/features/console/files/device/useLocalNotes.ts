import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import type { LocalNotes } from "@context/desktop-bridge";
import { useConsoleGrant } from "../../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../../placeholderData";
import type { ConsoleContext } from "../../types";
import { deviceCode } from "./deviceCodeEntry";
import { forgetWhichMac, heardFrom, heldHere, localNotesFor, onWhichMac } from "./localNotesDoor";
import type { MacAsleep } from "./macAsleep";
import type { NotesDoor } from "./notesDoor";
import { relayedNotes, type MacReach, type RelayedNotes } from "./relayedNotes";

/**
 * The door to a workspace kept on a Mac: the Mac app's own for its owner on the Mac that holds it, and the gateway's
 * way to that Mac for everybody in the workspace everywhere else. `undefined` for a workspace in the cloud.
 */
export function useLocalNotes(context: Pick<ConsoleContext, "id" | "hosting" | "role"> | null | undefined): NotesDoor | undefined {
  const mint = useConsoleGrant();
  const id = context?.id;
  useSyncExternalStore(onWhichMac, () => (id === undefined ? undefined : heldHere(id)), () => undefined);
  const inCloud = context != null && context.hosting !== "local";
  useEffect(() => {
    if (inCloud && id !== undefined) forgetWhichMac(id);
  }, [id, inCloud]);
  const own = localNotesFor(context);
  const onMac = context?.hosting === "local" ? context.id : null;
  const relayed = useMemo(() => onMac === null ? undefined : relayedNotes(
    MCP_ENDPOINT,
    async (refresh) => (await mint({ workspaceId: onMac as Id<"workspaces"> }, refresh)).accessToken,
    globalThis.fetch,
  ), [onMac, mint]);
  const here = useMemo(() => own === undefined || relayed === undefined ? undefined : ownDoor(own, relayed), [own, relayed]);
  return here ?? relayed;
}

/** What a command that landed changed, as the gateway's own `macChange` says it. */
const TOUCHES: Readonly<Record<string, "note" | "tree">> = { save: "note", create: "tree", move: "tree", trash: "tree", file_keep: "tree", arrange: "tree", sort: "tree", icon: "tree" };

/** This Mac's own door, until it says it holds no such workspace: the same command then goes to the Mac that does. */
function ownDoor(own: LocalNotes, relayed: RelayedNotes): NotesDoor {
  const tell = (workspaceId: string, touched: Record<string, unknown>) =>
    void relayed(workspaceId, { op: "touched", ...touched }).catch(() => undefined);
  const door: LocalNotes = async (workspaceId, command) => {
    // Who a place is open to is kept beside the workspace's members, not on this Mac.
    // A form is answered by the gateway's form tools, which then ask this Mac (`tools/localForms.js`).
    if (command.op === "access" || command.op === "share" || command.op === "form") return await relayed(workspaceId, command);
    const reply = await own(workspaceId, command);
    const here = reply.ok || reply.error !== "not_here";
    if (here && !reply.ok) return reply;
    heardFrom(workspaceId, here);
    // Changed on this Mac, which nobody else heard: said in the background, and never waited for.
    const kind = here ? TOUCHES[String(command.op)] : undefined;
    if (kind !== undefined) tell(workspaceId, { kind, ...(command.op === "save" ? { id: command.id } : {}) });
    return here ? reply : await relayed(workspaceId, command);
  };
  return Object.assign(door, {
    together: (async (workspaceId, asked) => {
      const done = await (await deviceCode()).togetherHere(own, workspaceId, asked);
      heardFrom(workspaceId, done !== null);
      if (done === null) return await relayed.together(workspaceId, asked);
      if (done.typed !== undefined) tell(workspaceId, { kind: "typed", ...done.typed });
      return done.answer;
    }) satisfies NotesDoor["together"],
  });
}

/** Which of these workspaces are on this very Mac, asked of the app once each. Until it answers, none is said to be. */
export function useOnThisMac(contexts: readonly Pick<ConsoleContext, "id" | "hosting" | "role">[]): (id: string) => boolean {
  const known = useSyncExternalStore(onWhichMac, () => contexts.map(({ id }) => String(heldHere(id))).join(), () => "");
  const latest = useRef(contexts);
  latest.current = contexts;
  // Fetched as soon as one is listed, while there is a connection, so its notes open without one later.
  const some = contexts.some(({ hosting }) => hosting === "local");
  useEffect(() => {
    if (some) deviceCode().catch(() => {});
  }, [some]);
  const asking = contexts.map(({ id, hosting, role }) => (hosting === "local" && role === "owner" ? id : "")).join();
  useEffect(() => {
    for (const context of latest.current) {
      const own = heldHere(context.id) === undefined ? localNotesFor(context) : undefined;
      void own?.(context.id, { op: "list" }).then(
        (reply) => { if (reply.ok || reply.error === "not_here") heardFrom(context.id, reply.ok); },
        () => undefined,
      );
    }
  }, [asking]);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `known` is what the answer is read from.
  return useCallback((id: string) => heldHere(id) === true, [known]);
}

const never = () => () => {};
const unknown = () => undefined;
const relayBehind = (door: NotesDoor | undefined) => (door !== undefined && "asleep" in door ? (door as RelayedNotes) : undefined);

/** Whether the Mac behind `door` was asleep when last asked. Never, for the Mac app's own door. */
export function useMacAsleep(door: NotesDoor | undefined): MacAsleep | undefined {
  const relayed = relayBehind(door);
  return useSyncExternalStore(relayed?.subscribe ?? never, relayed?.asleep ?? unknown, unknown);
}

/** What the last answer said of the Mac behind `door`; nothing for the Mac app's own door. */
export function useMacReach(door: NotesDoor | undefined): MacReach | undefined {
  const relayed = relayBehind(door);
  return useSyncExternalStore<MacReach | undefined>(relayed?.subscribe ?? never, relayed?.reach ?? unknown, unknown);
}
