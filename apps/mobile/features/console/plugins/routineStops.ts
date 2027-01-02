import { createContext, useContext, useEffect, useState } from "react";
import { readApp } from "@context/sdk/operations";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { cloudContext } from "../cloudId";
import { useOptionalConsoleData } from "../ConsoleDataContext";
import { appReadOrigin, appReadSend, type AppReadSend } from "../files/folderPage/appHost/appReadSend";
import { MCP_ENDPOINT } from "../placeholderData";

/** Asks how many routines stop with one app, by the id its switch goes by. Null when it can't be counted. */
type AskStops = (id: string) => Promise<number | null>;
export type RoutineStops = number | "counting" | null;

/** The apps whose routines stop with them, by the id their switch goes by, each with its own read. The page asks for no others. */
const READS: Readonly<Record<string, (send: AppReadSend) => Promise<unknown>>> = {
  "context-app-areas": (send) => readApp.call(send, { app: "areas", action: "stopping" }),
  "context-app-organization": (send) => readApp.call(send, { app: "organization", action: "stopping" }),
  "context-app-bots": (send) => readApp.call(send, { app: "bots", action: "stopping" }),
};
export const hasRoutines = (id: string) => Object.hasOwn(READS, id);

/** A page about to change something waits no longer than this for a number. */
const WAIT_MS = 8_000;

/** The number in the read's answer (`packages/sdk/stopping.js`), or null. */
export function stopsIn(body: unknown): number | null {
  const { known, routines } = (body ?? {}) as { known?: unknown; routines?: unknown };
  return known === true && typeof routines === "number" && Number.isInteger(routines) && routines >= 0 ? routines : null;
}

function useAskGateway(): AskStops {
  const data = useOptionalConsoleData();
  const mint = useConsoleGrant();
  const here = data === null || data.demo ? null : cloudContext(data);
  const origin = here === null ? null : appReadOrigin(MCP_ENDPOINT, here.slug);
  return async (id) => {
    if (here === null || origin === null || !hasRoutines(id)) return null;
    const workspaceId = here.id;
    const send = appReadSend({ origin, workspaceId, token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken });
    return stopsIn(await READS[id]!(send));
  };
}

/** How the count is asked for. A fixture or a test gives its own, having no gateway. */
export const AskStopsWith = createContext<() => AskStops>(useAskGateway);

/** Counted once, as the question opens. */
export function useRoutineStops(id: string): RoutineStops {
  const ask = useContext(AskStopsWith)();
  const [stops, setStops] = useState<RoutineStops>("counting");
  useEffect(() => {
    let live = true;
    const say = (count: number | null) => {
      if (live) setStops(count);
      live = false;
    };
    const timer = setTimeout(() => say(null), WAIT_MS);
    void ask(id).then(say, () => say(null));
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once: a number that moved while it is read helps nobody
  }, []);
  return stops;
}

export function stopsWords(stops: RoutineStops): string {
  if (stops === "counting") return "Counting its routines…";
  if (stops === null) return "Its routines couldn't be counted. Any it has will stop.";
  return stops === 0 ? "It has no routines to stop." : stops === 1 ? "1 routine stops." : `${stops} routines stop.`;
}
