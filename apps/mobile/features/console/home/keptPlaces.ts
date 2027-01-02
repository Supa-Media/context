import { deviceFirst } from "../../offline/deviceFirst";
import type { CacheScope } from "../../offline/keys";
import { openSavedCopies } from "../../offline/savedCopies";
import type { HomePin, HomeRecent } from "./homeModel";

/**
 * The pins and recent notes last answered for a workspace, kept on this device (the phone and desktop apps), so Home
 * draws the person's own list at once when they switch to it, online or not, and the server's answer replaces it.
 *
 * In the offline copy beside what the lists read out of the notes, so signing out, switching account, or leaving a
 * workspace clears it with the notes. Names and times only, never a note's words. Filed under the clearance that read
 * it and read back at exactly that one: a changed role never draws what was listed at another. A browser tab keeps none.
 */

const PATH = "places.json";
const VERSION = 1;

export interface KeptPlaces {
  pins: readonly HomePin[];
  recents: readonly HomeRecent[];
}

export async function keptPlaces(scope: CacheScope, workspaceId: string): Promise<KeptPlaces | null> {
  if (!deviceFirst()) return null;
  try {
    const store = await openSavedCopies();
    const saved = JSON.parse((await store?.readBody(scope, workspaceId, "lists", PATH)) ?? "null") as (Partial<KeptPlaces> & { v?: unknown }) | null;
    if (saved?.v !== VERSION || !Array.isArray(saved.pins) || !Array.isArray(saved.recents)) return null;
    return { pins: saved.pins, recents: saved.recents };
  } catch {
    return null;
  }
}

/** Keep what the server just answered. Never fails the drawing, and writes nothing once the session it was asked in (`epoch`) has ended. */
export function keepPlaces(epoch: number, scope: CacheScope, workspaceId: string, { pins, recents }: KeptPlaces): void {
  if (!deviceFirst()) return;
  void (async () => {
    const store = await openSavedCopies();
    await store?.writeBody(epoch, scope, workspaceId, "lists", PATH, JSON.stringify({ v: VERSION, pins, recents }));
  })().catch(() => undefined);
}
