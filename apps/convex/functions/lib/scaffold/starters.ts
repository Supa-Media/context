/**
 * Laying the starter note beside a fresh layout (SUPA-205; the words are
 * `packages/shared/src/starterNotes.cjs`).
 *
 * Runs only after `scaffoldContext` wrote a layout into a bucket it found empty, so a workspace that already held anything, and every existing
 * workspace, is never given one. The note is checked and written on its own,
 * the scaffolder's second guard: a key that exists is left byte for byte. A
 * refusal is tried again (`SCAFFOLD_RETRY_MS`), then logged and dropped: the layout stands without its starter.
 */

import { starterFiles, type StarterKind } from "@context/shared/src/starterNotes.cjs";
import { SCAFFOLD_RETRY_MS } from "./run";
import type { ScaffoldStore } from "./store";

export async function layStarterNotes(
  store: ScaffoldStore,
  kind: StarterKind,
  layout: { standardFolders: boolean },
  log: (event: string, details: Record<string, unknown>) => void = (event, details) =>
    console.log(JSON.stringify({ event, ...details })),
  retryMs: readonly number[] = SCAFFOLD_RETRY_MS,
): Promise<{ written: string[]; skipped: string[]; failed: string[] }> {
  const written: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const file of starterFiles(kind, layout)) {
    for (let attempt = 0; ; attempt += 1) {
      try {
        if ((await store.get(file.key)) !== null) {
          skipped.push(file.key);
          break;
        }
        // Private, as every note at a personal workspace's root starts.
        const put = await store.put(file.key, file.body, { onlyIf: { absent: true }, tier: "private" });
        // Refused because the name is taken, yet nothing reads back there: an earlier try left a name with no note.
        if (put === null && (await store.get(file.key)) === null) throw new Error("name taken, no note");
        (put === null ? skipped : written).push(file.key);
        break;
      } catch {
        const wait = retryMs[attempt];
        if (wait === undefined) {
          // The error can name the bucket; the key and the count are enough to find it.
          failed.push(file.key);
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, wait));
      }
    }
  }
  log("starter_notes_laid", { kind, written: written.length, skipped: skipped.length, failed: failed.length });
  return { written, skipped, failed };
}
