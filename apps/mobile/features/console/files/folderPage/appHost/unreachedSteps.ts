/**
 * The names a project's open lifecycle steps wait on that reach no inbox (SUPA-201): the Projects app's own read
 * (`packages/projects/unreached.js`), asked through the SDK. An agent gets the same from `orient { about: "health" }`.
 */
import { readApp } from "@context/sdk/operations";
import type { NoInbox } from "@context/sdk/folder";
import type { AppReadSend } from "./appReadSend";

/** The answer's rows, each a step id and a name; null for no answer or one the gateway couldn't look up. */
export function readUnreached(body: unknown): NoInbox[] | null {
  if (body === null || typeof body !== "object") return null;
  const { known, steps } = body as { known?: unknown; steps?: unknown };
  if (known !== true || !Array.isArray(steps)) return null;
  return steps.flatMap((row: unknown): NoInbox[] => {
    if (row === null || typeof row !== "object") return [];
    const { step, name } = row as { step?: unknown; name?: unknown };
    return typeof step === "string" && step !== "" && typeof name === "string" && name.trim() !== "" ? [{ step, name: name.trim() }] : [];
  });
}

/** One ask for one sheet: its names with no inbox, or null when it can't be had. */
export const askUnreached = async (send: AppReadSend, path: string): Promise<NoInbox[] | null> =>
  readUnreached(await readApp.call(send, { app: "projects", action: "unreached", args: { path } }));
