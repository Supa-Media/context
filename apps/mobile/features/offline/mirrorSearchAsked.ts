import { during } from "../observability/timing/stalls";
import type { CacheScope } from "./keys";
import { readNoteBodyAt } from "./mirror";
import type { DeviceSearchAnswer } from "./mirrorSearch";
import type { MirrorStore } from "./mirrorStoreCore";
import { docOf, fold, foldChar, nameScore, rankDocs, type Doc } from "./searchRank";

/** How many of the notes found are read to be ranked by their words. The best by name come first, then the newest. */
export const RANKED_NOTES = 200;
const READ_BATCH = 32;

/** The blocks with a letter that folds to another: cased and accented scripts, and letters composed of two. Every other character is only itself. */
const LETTERED = [
  [0xc0, 0x58f], [0x620, 0x6ff], [0x900, 0xdff], [0xf00, 0x109f], [0x10a0, 0x10ff], [0x13a0, 0x13ff], [0x1b00, 0x1bff], [0x1c80, 0x1cbf],
  [0x1e00, 0x218f], [0x24b6, 0x24ea], [0x2c00, 0x2dff], [0x3040, 0x30ff], [0xa640, 0xa7ff], [0xab70, 0xabbf], [0xf900, 0xfb4f], [0xff21, 0xff5a],
] as const;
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
    // A capital at the end of a word folds to the letter's final form.
    forms.set("ς", `${forms.get("ς") ?? ""}Σ`);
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

/** How many notes one statement looks through: the phone's other reads go between them. */
export const LOOKED_AT_ONCE = 1_000;

/** One for each word in the name, and a name that has them all before any that does not. */
function byName(path: string, heading: string | null, terms: readonly string[], whole: string): number {
  const name = { foldedTitle: fold(heading ?? (path.split("/").pop() ?? path).replace(/\.md$/i, "")), foldedPath: fold(path) };
  const all = nameScore(name, terms, whole);
  return all !== null ? 1_000 + all : terms.filter((term) => name.foldedTitle.includes(term) || name.foldedPath.includes(term)).length;
}

/** `undefined` is a copy that cannot be asked this way, or a search that is `over`. */
export async function searchAsked(
  store: MirrorStore, scope: CacheScope, workspaceId: string, terms: readonly string[], limit: number, over: () => boolean,
): Promise<DeviceSearchAnswer | undefined> {
  if (store.searchNotes === undefined) return undefined;
  const whole = terms.join(" ");
  // No word is not every note: nothing is looked for, and the counts are still said.
  const words = terms.length === 0 ? [["", ""] as const] : during("search", () => terms.map(patternsOf));
  const answer = { searched: 0, encryptedSkipped: 0, matchCount: 0, mirrored: true };
  const named: { path: string; etag: string; at: number; score: number }[] = [];
  for (let after = "", more = true; more; ) {
    const raw = await store.searchNotes(scope, workspaceId, words, after, LOOKED_AT_ONCE);
    if (raw === null || over()) return undefined;
    during("search", () => {
      const page = JSON.parse(raw) as { looked: number; encrypted: number; last: string | null; found: [string, string, number | null, string | null][] };
      answer.searched += page.looked - page.encrypted;
      answer.encryptedSkipped += page.encrypted;
      answer.matchCount += page.found.length;
      for (const [path, etag, at, heading] of page.found) named.push({ path, etag, at: at ?? 0, score: byName(path, heading, terms, whole) });
      after = page.last ?? "";
      more = page.looked === LOOKED_AT_ONCE;
    });
  }
  const best = named.sort((a, b) => b.score - a.score || b.at - a.at).slice(0, Math.max(limit, RANKED_NOTES));
  const docs: Doc[] = [];
  for (let at = 0; at < best.length; at += READ_BATCH) {
    const batch = best.slice(at, at + READ_BATCH);
    const bodies = await Promise.all(batch.map(({ path, etag }) => readNoteBodyAt(store, scope, workspaceId, path, etag)));
    if (over()) return undefined;
    during("search", () => batch.forEach(({ path, etag }, n) => {
      const body = bodies[n];
      if (typeof body === "string") docs.push(docOf(path, etag, body));
    }));
  }
  return { ...answer, hits: during("search", () => rankDocs(docs, terms, limit).hits) };
}
