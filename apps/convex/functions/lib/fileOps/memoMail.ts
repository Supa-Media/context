/**
 * The control plane's save of a read-only mail note, a memo (`packages/shared/src/memoMail.cjs`;
 * `docs/decisions/note-mail.md`, "A memo"): the app's save that goes this way is held to the rule the gateway's saves
 * are. Only a save that posts in a memo or turns one on or off reads the area above it, so an ordinary save pays nothing.
 *
 * Kept while the app still saves here: this save runs the editing engine itself and writes the object's keys through
 * its door, so the workspace object's own memo check (`apps/mcp/src/workspaceStore/memoCheck.js`), which runs on the
 * saves the object runs, never sees it. TODO(memo): remove once every app save goes through the gateway
 * (`files.app-saves-in-objects` on for everyone, `docs/decisions/storage-and-credentials/app-saves-through-gateway.md`).
 */

import { areaAboutPaths, memoAsked, memoRefusal, postersFromAbouts } from "@context/shared/src/memoMail.cjs";
import { isEncryptedNote } from "../noteEncryption";
import { FileOpError } from "./errors";
import type { FileStore } from "./store";

/** Throws `MAIL_READ_ONLY` when `actorName` (a person's handle, or null for nobody's) may not make this save. */
export async function assertMemoAllows(
  store: FileStore,
  options: { path: string; stored: string | null; next: string; actorName: string | null | undefined },
): Promise<void> {
  if (!memoAsked(options.stored, options.next)) return;
  const abouts = await Promise.all(
    areaAboutPaths(options.path).map(async (about) => {
      try {
        const found = await store.get(about);
        if (found === null) return null;
        const text = await found.text();
        return isEncryptedNote(text) ? null : text;
      } catch {
        return null;
      }
    }),
  );
  const refusal = memoRefusal({
    stored: options.stored,
    next: options.next,
    posters: postersFromAbouts(abouts),
    who: { person: options.actorName ?? null, bots: [] },
  });
  if (refusal !== null) throw new FileOpError("MAIL_READ_ONLY", refusal);
}
