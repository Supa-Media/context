import { useMeetingsWaiting } from "../../meetings/host/useMeetingsWaiting";
import type { WaitingOnDevice } from "../settings/panels/AppWaiting";
import type { ConsoleContext } from "../types";

/** Whether something bound for this workspace, by its handle, is the open one's. `null` was bound for none by name. */
export type ForWorkspace = (handle: string | null) => boolean;

/**
 * What each app that keeps things on the device still has there for one workspace, by the id its switch goes by. Asked
 * only while the app is off, so an app that stores everything as notes has no line here.
 */
export type AppsWaiting = Readonly<Record<string, ((here: ForWorkspace) => readonly WaitingOnDevice[]) | undefined>>;

export const appsWaiting: AppsWaiting = { "context-app-meetings": useMeetingsWaiting };

/**
 * Something bound for no workspace, or for one this person can't reach any more, is their own workspace's: otherwise no
 * page would name it.
 */
export function forWorkspace(open: Pick<ConsoleContext, "slug" | "kind" | "role"> | null, all: readonly Pick<ConsoleContext, "slug">[]): ForWorkspace {
  const own = open?.kind === "personal" && open.role === "owner";
  return (handle) => open !== null && (handle === open.slug || (own && (handle === null || !all.some(({ slug }) => slug === handle))));
}
