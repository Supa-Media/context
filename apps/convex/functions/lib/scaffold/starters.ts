/**
 * Laying the starter notes beside a fresh layout (SUPA-205; the words are
 * `packages/shared/src/starterNotes.cjs`).
 *
 * Runs only after `scaffoldContext` wrote a layout into a bucket it found empty
 * (`created`), so a workspace that already held anything, and every existing
 * workspace, is never given them. Each note is checked and written on its own,
 * the scaffolder's second guard: a key that exists is left byte for byte. A
 * refusal is logged and dropped: the layout stands without its starters.
 */

import { starterFiles, type StarterKind } from "@context/shared/src/starterNotes.cjs";
import type { ScaffoldStore } from "./store";

export async function layStarterNotes(
  store: ScaffoldStore,
  kind: StarterKind,
  layout: { standardFolders: boolean },
  log: (event: string, details: Record<string, unknown>) => void = (event, details) =>
    console.log(JSON.stringify({ event, ...details })),
): Promise<{ written: string[]; skipped: string[]; failed: string[] }> {
  const written: string[] = [];
  const skipped: string[] = [];
  const failed: string[] = [];
  for (const file of starterFiles(kind, layout)) {
    try {
      if ((await store.get(file.key)) !== null) {
        skipped.push(file.key);
        continue;
      }
      // Private, as every note at a personal workspace's root starts.
      const put = await store.put(file.key, file.body, { onlyIf: { absent: true }, tier: "private" });
      (put === null ? skipped : written).push(file.key);
    } catch {
      // The error can name the bucket; the key and the count are enough to find it.
      failed.push(file.key);
    }
  }
  log("starter_notes_laid", { kind, written: written.length, skipped: skipped.length, failed: failed.length });
  return { written, skipped, failed };
}
