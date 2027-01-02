import type { NeedsMore, Nothing } from "../needsMore";
import { api } from "@context/convex/_generated/api";
import type { Id } from "@context/convex/_generated/dataModel";
import { ConvexError } from "convex/values";
import { useRouter, type Href } from "expo-router";
import { useCallback } from "react";
import { useQueryWhileSignedIn } from "../../useQueryWhileSignedIn";

export { grantRetryAfterMs } from "../../../agent/consoleGrantCache";
export { now } from "../../../observability/timing/queue";
export { sendClock } from "../../../observability/timing/sendClock";
export { cleanPathIndexOf, resolveCleanNotePath } from "../../../urls/cleanUrls";
export { useOptionalConsoleData } from "../../ConsoleDataContext";
export { capabilitiesForRole } from "../../capabilities";
export { cloudIdOf } from "../../cloudId";
export { archiveFolderNow } from "../../files/jobIcons/jobFoldersNow";
export { baseName, displayName } from "../../files/paths";
export { consoleOrigin } from "../../files/shareOrigin";
export { noteFromQuery, settingsHref } from "../../nav";
export { noteLinkPath } from "../../noteLink";
export { useAreasOn } from "../../plugins/areasOn";
export { useBotsOn } from "../../plugins/botsOn";

export function useBotHooks(workspaceId: string | null) {
  return useQueryWhileSignedIn(api.functions.botHooks.botHookList, workspaceId === null ? "skip" : { workspaceId: workspaceId as Id<"workspaces"> });
}

export function refusalOf(error: unknown): unknown {
  return error instanceof ConvexError ? error.data : null;
}

export function useOpenAddress() {
  const router = useRouter();
  return useCallback((address: string) => router.push(address as Href), [router]);
}

type Fits<Host extends Contract, Contract> = Host;
export type HostPlaces = Fits<typeof import("./places"), typeof import("@context/mail/host/places")>;
export type HostPlacesAsks = Nothing<NeedsMore<typeof import("./places"), typeof import("@context/mail/host/places")>>;
