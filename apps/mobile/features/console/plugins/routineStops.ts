import { createContext, useContext, useEffect, useState } from "react";
import type { Id } from "@context/convex/_generated/dataModel";
import { useConsoleGrant } from "../../agent/useConsoleGrant";
import { cloudContext } from "../cloudId";
import { useOptionalConsoleData } from "../ConsoleDataContext";
import { postDataSync } from "../files/data/dataSync";
import { areaRoutinesUrl } from "../files/folderPage/useAreaRoutineState";
import { MCP_ENDPOINT } from "../placeholderData";

/** Asks how many routines stop with one app, by its short id. Null when it can't be counted. */
type AskStops = (app: string) => Promise<number | null>;
export type RoutineStops = number | "counting" | null;

/** The apps whose routines stop with them, by the id their switch goes by, so the page asks for no others. */
const WITH_ROUTINES: ReadonlySet<string> = new Set(["context-app-areas"]);
export const hasRoutines = (id: string) => WITH_ROUTINES.has(id);

const TIMEOUT_MS = 8_000;

/** The number for `app` in the gateway's answer (`apps/mcp/src/http/areaRoutinesRoute.js` `stops`), or null. */
export function stopsIn(body: unknown, app: string): number | null {
  const stops = (body as { stops?: Record<string, unknown> } | null)?.stops;
  const count = typeof stops === "object" && stops !== null && Object.hasOwn(stops, app) ? stops[app] : null;
  return typeof count === "number" && Number.isInteger(count) && count >= 0 ? count : null;
}

function useAskGateway(): AskStops {
  const data = useOptionalConsoleData();
  const mint = useConsoleGrant();
  const here = data === null || data.demo ? null : cloudContext(data);
  const url = here === null ? null : areaRoutinesUrl(MCP_ENDPOINT, here.slug);
  return async (app) => {
    if (here === null || url === null) return null;
    const workspaceId = here.id;
    const answer = await postDataSync({
      url,
      token: async (refresh) => (await mint({ workspaceId: workspaceId as Id<"workspaces"> }, refresh)).accessToken,
      payload: { workspaceId, stops: true },
      timeoutMs: TIMEOUT_MS,
    });
    return answer?.status === 200 ? stopsIn(answer.body, app) : null;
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
    void ask(id.replace(/^context-app-/, "")).catch(() => null).then((count) => live && setStops(count));
    return () => void (live = false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once: a number that moved while it is read helps nobody
  }, []);
  return stops;
}

export function stopsWords(stops: RoutineStops): string {
  if (stops === "counting") return "Counting its routines…";
  if (stops === null) return "Its routines couldn't be counted. Any it has will stop.";
  return stops === 0 ? "It has no routines to stop." : stops === 1 ? "1 routine stops." : `${stops} routines stop.`;
}
