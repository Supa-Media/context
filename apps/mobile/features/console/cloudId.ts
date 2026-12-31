import { selectedContext, type ConsoleContext, type ConsoleData } from "./types";

/**
 * A workspace's id for a call to the cloud, or `null` for one hosted on a Mac.
 *
 * The console keeps things beside a workspace's notes in the cloud: what was
 * opened last, who has which note open, copies for offline. Each of those would
 * send a local note's name, or its words, off the Mac that keeps it. They all
 * take a missing id as "nothing to do", so this is what they are given.
 */
export function cloudIdOf(context: Pick<ConsoleContext, "id" | "hosting"> | null | undefined): string | null {
  return context == null || context.hosting === "local" ? null : context.id;
}

/** The open workspace for a feature the cloud answers, or `null` when it is hosted on a Mac: its paths and words are never asked about there. */
export function cloudContext(data: ConsoleData): ConsoleContext | null {
  const current = selectedContext(data);
  return cloudIdOf(current) === null ? null : current;
}
