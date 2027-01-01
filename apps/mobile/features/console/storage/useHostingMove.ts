import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { getDesktopBridge, type MoveWorkspace } from "@context/desktop-bridge";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import type { ConsoleData } from "../types";
import type { HostingMove, HostingMoveState, HostingPlace } from "./hostingMove";
import { hostingMoveRun, type HostingMoveRun, type MoveDoors } from "./hostingMoveRun";
import type { HostingServer } from "./serverDoor";
import { useHostingServers } from "./useHostingServers";

/** The desktop app's own door, on a Mac or Linux: absent in a browser, on a phone, and in an app from before it could move a workspace. */
function door(): MoveWorkspace | undefined {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  if (bridge?.shell?.app !== "context-desktop") return undefined;
  return typeof bridge.moveWorkspace === "function" ? bridge.moveWorkspace : undefined;
}

/** Kept outside the screens: a move carries on while its owner looks at something else, and is found again after. */
interface Held {
  run: HostingMoveRun;
  /** The server it is to or from, once one was picked. Absent for the computer this window is on. */
  on?: HostingServer;
}
const runs = new Map<string, Held>();
const IDLE: HostingMoveState = { kind: "idle" };
const never = () => () => {};
const idle = () => IDLE;
const nothing = () => {};
/** No computer to ask: this window is on none that can move it, and no server was picked. */
const nowhere: MoveWorkspace = async () => ({ ok: false, status: 503 });

/**
 * The move of the workspace on screen. Its owner can make one from the desktop app, between the cloud and that computer
 * (`plan`), and from anywhere between the cloud and a server of theirs (`planOn`). Anybody else gets neither.
 */
export function useHostingMove(data: ConsoleData): HostingMove {
  const mint = useConsoleGrant();
  const context = data.contexts.find((one) => one.id === data.selectedContextId);
  const mac = door();
  const own = !data.demo && context?.role === "owner" && context.kind === "shared";
  const id = own ? context.id : null;
  const name = `@${context?.slug ?? ""}`;
  const { servers, through } = useHostingServers(id, data.contexts.map((one) => one.id), context?.hosting);

  const approve = useCallback(async (to: HostingPlace) => {
    if (id === null) throw new Error("No workspace");
    const { approveMove } = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
      ? await import("../shared/pairHost")
      : // eslint-disable-next-line @typescript-eslint/no-require-imports
        require("../shared/pairHost") as typeof import("../shared/pairHost");
    return await approveMove(MCP_ENDPOINT, id, to, () => mint({ workspaceId: id as Id<"workspaces"> }));
  }, [id, mint]);

  const at = useMemo(() => {
    if (id === null) return null;
    const doors = (on: HostingServer | undefined): MoveDoors =>
      {
      if (on === undefined) return { mac: mac ?? nowhere, approve, name };
      const { move, connect } = through(on);
      return { mac: move, connect, on: on.name, approve, name };
    };
    let held = runs.get(id);
    if (held === undefined) runs.set(id, (held = { run: hostingMoveRun(id, doors(undefined)) }));
    return { held, doors };
  }, [approve, id, mac, name, through]);

  useEffect(() => {
    if (at === null) return;
    at.held.run.through(at.doors(at.held.on));
    if (mac !== undefined && at.held.on === undefined) at.held.run.resume();
  }, [at, mac]);

  // A switch to or from a server whose answer was lost, found by asking it. A move on screen is left alone.
  const unanswered = servers.find((server) => server.pending != null);
  useEffect(() => {
    if (at === null || unanswered === undefined || at.held.run.get().kind !== "idle") return;
    at.held.on = unanswered;
    at.held.run.through(at.doors(unanswered));
    at.held.run.resume();
  }, [at, unanswered]);

  const run = at?.held.run ?? null;
  const state = useSyncExternalStore(run?.onChange ?? never, run?.get ?? idle, idle);
  const here: HostingPlace = context?.hosting === "local" ? "mac" : "cloud";
  return useMemo(() => {
    if (at === null || run === null) return { state: IDLE, start: nothing, cancel: nothing, retry: nothing, close: nothing };
    const plan = (to: HostingPlace, on?: HostingServer) => {
      if (to === here || run.busy()) return;
      at.held.on = on;
      run.through(at.doors(on));
      run.plan(to);
    };
    return {
      state,
      ...(at.held.on === undefined ? {} : { on: at.held.on.name }),
      ...(mac === undefined ? {} : { plan: (to: HostingPlace) => plan(to) }),
      ...(servers.length === 0 ? {} : { servers, planOn: plan }),
      start: run.start, cancel: run.cancel, retry: run.retry, close: run.close,
    };
  }, [at, here, mac, run, servers, state]);
}
