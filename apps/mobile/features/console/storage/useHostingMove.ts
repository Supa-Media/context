import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { getDesktopBridge, type MoveWorkspace } from "@context/desktop-bridge";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { MCP_ENDPOINT } from "../placeholderData";
import type { ConsoleData } from "../types";
import type { HostingMove, HostingMoveState, HostingPlace } from "./hostingMove";
import { hostingMoveRun, type HostingMoveRun, type MoveDoors } from "./hostingMoveRun";

/** The Mac app's own door: absent in a browser, on a phone, and in a Mac app from before it could move a workspace. */
function door(): MoveWorkspace | undefined {
  const bridge = Platform.OS === "web" ? getDesktopBridge() : null;
  if (bridge?.shell?.app !== "context-desktop" || bridge.shell.platform !== "macos") return undefined;
  return typeof bridge.moveWorkspace === "function" ? bridge.moveWorkspace : undefined;
}

/** Kept outside the screens: a move carries on while its owner looks at something else, and is found again after. */
const runs = new Map<string, HostingMoveRun>();
const IDLE: HostingMoveState = { kind: "idle" };
const never = () => () => {};
const idle = () => IDLE;
const nothing = () => {};

/** The move of the workspace on screen. Its owner, in the Mac app, can make one; anybody else gets no `plan`. */
export function useHostingMove(data: ConsoleData): HostingMove {
  const mint = useConsoleGrant();
  const context = data.contexts.find((one) => one.id === data.selectedContextId);
  const mac = door();
  const own = !data.demo && context?.role === "owner" && context.kind === "shared" && mac !== undefined;
  const id = own ? context.id : null;
  const name = `@${context?.slug ?? ""}`;

  const approve = useCallback(async (to: HostingPlace) => {
    if (id === null) throw new Error("No workspace");
    const { approveMove } = process.env.EXPO_PUBLIC_CODE_SPLIT === "1"
      ? await import("../shared/deviceWorkspace")
      : // eslint-disable-next-line @typescript-eslint/no-require-imports
        require("../shared/pairHost") as typeof import("../shared/pairHost");
    return await approveMove(MCP_ENDPOINT, id, to, () => mint({ workspaceId: id as Id<"workspaces"> }));
  }, [id, mint]);

  const run = useMemo(() => {
    if (id === null || mac === undefined) return null;
    const doors: MoveDoors = { mac, approve, name };
    let held = runs.get(id);
    if (held === undefined) runs.set(id, (held = hostingMoveRun(id, doors)));
    return { held, doors };
  }, [approve, id, mac, name]);

  useEffect(() => {
    run?.held.through(run.doors);
    run?.held.resume();
  }, [run]);

  const held = run?.held ?? null;
  const state = useSyncExternalStore(held?.onChange ?? never, held?.get ?? idle, idle);
  const here: HostingPlace = context?.hosting === "local" ? "mac" : "cloud";
  return useMemo(() => held === null
    ? { state: IDLE, start: nothing, cancel: nothing, retry: nothing, close: nothing }
    : {
      state,
      plan: (to) => { if (to !== here) held.plan(to); },
      start: held.start, cancel: held.cancel, retry: held.retry, close: held.close,
    }, [held, here, state]);
}
