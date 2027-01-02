import { during } from "../observability/timing/stalls";
import type { CacheScope } from "./keys";
import { readNoteBodyAt } from "./mirror";
import type { DeviceSearchAnswer } from "./mirrorSearch";
import type { MirrorStore } from "./mirrorStoreCore";
import { docOf, fold, foldChar, nameScore, rankDocs, type Doc } from "./searchRank";

/** How many of the notes found are read to be ranked by their words. The best by name come first, then the newest. */
export const RANKED_NOTES = 200;
const READ_BATCH = 32;

/** Where letters have a case or an accent: Latin, Greek, Cyrillic, Armenian, Georgian, kana and their extensions. */
const LETTERED = [[0xc0, 0x58f], [0x10a0, 0x10ff], [0x1c80, 0x1cbf], [0x1e00, 0x1fff], [0x2100, 0x214f], [0x2c00, 0x2dff], [0x3040, 0x30ff], [0xa640, 0xa7ff]] as const;
let forms: Map<string, string> | undefined;

/** Every way a folded letter may be written, from the same folding the ranking uses. */
function formsOf(letter: string): string {
  if (forms === undefined) {
    forms = new Map();
    for (const [from, to] of LETTERED) {
      for (let code = from; code <= to; code += 1) {
        const written = String.fromCharCode(code);
        const folded = foldChar(written);
        if (folded !== written) forms.set(folded, (forms.get(folded) ?? "") + written);
      }
    }
  }
  const code = letter.charCodeAt(0);
  // A Hangul syllable folds to its first consonant.
  const syllables = code >= 0x1100 && code <= 0x1112 ? [0, 587].map((at) => String.fromCharCode(0xac00 + (code - 0x1100) * 588 + at)).join("-") : "";
  return letter + (letter >= "a" && letter <= "z" ? letter.toUpperCase() : "") + (forms.get(letter) ?? "") + syllables;
}

/** A folded word as LIKE finds it unaccented, and as GLOB finds it however it is written. Words are letters and digits, so nothing needs escaping. */
export function patternsOf(term: string): readonly [string, string] {
  return [`%${term}%`, `*${[...term].map((letter) => { const all = formsOf(letter); return all === letter ? letter : `[${all}]`; }).join("")}*`];
}

/** `undefined` is a copy that cannot be asked this way. */
export async function searchAsked(store: MirrorStore, scope: CacheScope, workspaceId: string, terms: readonly string[], limit: number): Promise<DeviceSearchAnswer | undefined> {
  if (store.searchNotes === undefined) return undefined;
  // No word is not every note: nothing is looked for, and the counts are still said.
  const raw = await store.searchNotes(scope, workspaceId, terms.length === 0 ? [["", ""]] : terms.map(patternsOf));
  if (raw === null) return undefined;
  const { best, ...answer } = during("search", () => {
    const { searched, encrypted, found } = JSON.parse(raw) as { searched: number; encrypted: number; found: [string, string, string | null][] };
    const whole = terms.join(" ");
    const scored = found.map(([path, etag, heading]) => ({
      path, etag,
      score: nameScore({ foldedTitle: fold(heading ?? (path.split("/").pop() ?? path).replace(/\.md$/i, "")), foldedPath: fold(path) }, terms, whole) ?? -1,
    }));
    return { searched, encryptedSkipped: encrypted, matchCount: found.length, mirrored: true, best: scored.sort((a, b) => b.score - a.score).slice(0, Math.max(limit, RANKED_NOTES)) };
  });
  const docs: Doc[] = [];
  for (let at = 0; at < best.length; at += READ_BATCH) {
    const batch = best.slice(at, at + READ_BATCH);
    const bodies = await Promise.all(batch.map(({ path, etag }) => readNoteBodyAt(store, scope, workspaceId, path, etag)));
    during("search", () => batch.forEach(({ path, etag }, n) => {
      const body = bodies[n];
      if (typeof body === "string") docs.push(docOf(path, etag, body));
    }));
  }
  return { ...answer, hits: during("search", () => rankDocs(docs, terms, limit).hits) };
}
