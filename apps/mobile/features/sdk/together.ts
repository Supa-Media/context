/**
 * The console's side of `@context/sdk/together`: how one app's pages show another app's things, only if they are there.
 * Put `TogetherProvider` with this host around the pages apps draw. It names no app: folders come from the listings, and
 * buttons from the caller. Reads, refusals and what may be logged: `docs/decisions/app-and-console/app-screens.md`.
 */
import { useEffect, useMemo, useRef } from "react";
import type { TogetherData, TogetherFault, TogetherHost } from "@context/sdk/together";
import type { Answer } from "@context/sdk/togetherAsk";
import { isRowRole } from "@context/shared/src/folderRoles.cjs";
import { capabilitiesForRole } from "../console/capabilities";
import { onBucketWrite } from "../console/files/bucketWrites";
import { isReadCancelled } from "../console/files/folderReadQueue";
import { jobFolder, type JobListings } from "../console/files/jobIcons/folderJobs";
import type { FolderListSource } from "../console/files/listBlock/model";
import { appInstalled, type ContextPluginsView } from "../console/plugins/contextPlugins";
import { reportError } from "../observability/client";
import { LIST_SIGNAL_FLOOR_MS } from "../offline/folderListSource";
import { onMirrorListed, onMirrorNotesChanged } from "../offline/mirrorEvents";
import { useReachability } from "../offline/reachability";

type Reads = Pick<FolderListSource, "queryNotes" | "queryOffer" | "isOffline">;
type Listener = Parameters<TogetherData["subscribe"]>[0];

/** The Data API's own word for what went wrong, or one for all the rest: a message may quote what was read. */
function wordFor(error: unknown): string {
  // Nothing came back: no network, a time-out, or no grant to ask with.
  if (isReadCancelled(error)) return "offline";
  if (!(error instanceof Error)) return "unavailable";
  const word = error.message;
  if (word === "note_query_unreached") return "offline";
  if (word === "folder_query_refused") return "refused";
  return /^[a-z_]{1,40}$/.test(word) ? word : "unavailable";
}

/** One reader's reading of one workspace, and `returned`, to say the connection is back. */
export function togetherData(workspaceId: string, reads: Reads): { data: TogetherData; returned: () => void } {
  const listeners = new Set<Listener>();
  const offline = () => reads.isOffline?.() === true;
  // Offline nothing is asked again, so what is on the page stays there.
  const tell = (paths: readonly string[] | null) => {
    if (!offline()) for (const listener of [...listeners]) listener(paths);
  };

  let toldAt = -Infinity;
  let waiting: ReturnType<typeof setTimeout> | null = null;
  const anything = () => {
    if (waiting !== null) clearTimeout(waiting);
    waiting = null;
    toldAt = Date.now();
    tell(null);
  };
  // The background sync says "something changed" as often as every ten seconds, and never what. One wait for the whole
  // page, as long as a list's own, keeps its questions in one turn.
  const signalled = (changed: string) => {
    if (changed !== workspaceId || waiting !== null) return;
    const wait = toldAt + LIST_SIGNAL_FLOOR_MS - Date.now();
    if (wait <= 0) anything();
    else waiting = setTimeout(anything, wait);
  };

  let stops: (() => void)[] = [];
  const listen = () => {
    stops = [
      onBucketWrite((write) => {
        if (write.workspaceId === workspaceId) tell([write.path]);
      }),
      onMirrorListed(signalled),
      onMirrorNotesChanged(signalled),
    ];
  };
  const quiet = () => {
    for (const stop of stops) stop();
    stops = [];
    if (waiting !== null) clearTimeout(waiting);
    waiting = null;
  };

  const ask = async (input: Parameters<TogetherData["ask"]>[0][number]): Promise<Answer> => {
    if (offline()) return { error: "offline" };
    try {
      const page = await ("offer" in input ? reads.queryOffer?.(input) : reads.queryNotes?.(input));
      return page ? { page } : { error: "offline" };
    } catch (error) {
      return { error: offline() ? "offline" : wordFor(error) };
    }
  };
  return {
    returned: () => tell(null),
    data: {
      // Sent apart: joining them on the server was measured and saves no rows.
      ask: (inputs) => Promise.all(inputs.map(ask)),
      subscribe: (listener) => {
        listeners.add(listener);
        if (listeners.size === 1) listen();
        return () => {
          if (listeners.delete(listener) && listeners.size === 0) quiet();
        };
      },
    },
  };
}

const reported = new Set<string>();
/** A fault once per visit: a broken section is on every page that shows it. */
export function togetherFault({ part, name, why }: TogetherFault): void {
  const said = `together ${part} ${name}: ${why}`;
  if (reported.has(said)) return;
  reported.add(said);
  reportError(new Error(said));
}

export function togetherHost({ data, listings, role, plugins, buttons }: {
  data: TogetherData;
  listings: JobListings;
  role: string | undefined;
  plugins: ContextPluginsView | undefined;
  buttons: TogetherHost["buttons"];
}): TogetherHost {
  return {
    data,
    // By its job, never a default name: a name nothing answers to would be asked about on every page.
    folder: (job) => (isRowRole(job) ? jobFolder(listings, job, "") || null : null),
    appOn: (app) => appInstalled(plugins, app),
    canWrite: capabilitiesForRole(role).canEdit,
    buttons,
    onFault: togetherFault,
  };
}

/** `null` until there is a workspace to read, where everything counts as missing. */
export function useTogetherHost({ workspaceId, reads, listings, role, plugins, buttons }: {
  workspaceId: string | undefined;
  /** The console's folder lists for this workspace and role. Another one forgets what was read. */
  reads: Reads | undefined;
  listings: JobListings;
  role: string | undefined;
  plugins: ContextPluginsView | undefined;
  buttons: TogetherHost["buttons"];
}): TogetherHost | null {
  const held = useMemo(() => (workspaceId === undefined || reads === undefined ? null : togetherData(workspaceId, reads)), [workspaceId, reads]);
  const connected = useReachability() !== "offline";
  const wasConnected = useRef(connected);
  useEffect(() => {
    const back = connected && !wasConnected.current;
    wasConnected.current = connected;
    if (!back || held === null) return undefined;
    // After this turn, once the folder lists have heard of the connection too.
    const soon = setTimeout(held.returned, 0);
    return () => clearTimeout(soon);
  }, [connected, held]);
  return useMemo(
    () => (held === null ? null : togetherHost({ data: held.data, listings, role, plugins, buttons })),
    [held, listings, role, plugins, buttons],
  );
}
