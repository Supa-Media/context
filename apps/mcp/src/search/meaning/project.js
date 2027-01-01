/**
 * Turning one note into the passages its meaning index holds.
 *
 * ## Passages, not notes
 *
 * A fingerprint of a whole long note is a blur of everything in it; a search
 * for one thing it says lands far from it. So a note is cut into overlapping
 * passages of about a paragraph or three, each fingerprinted on its own, with
 * the note's title in front so a passage deep in a note still carries what the
 * note is about. The best passage decides where the note ranks.
 *
 * **At most `MEANING_MAX_PASSAGES` per note.** The rest of a very long note is
 * still found by its words (exact search has no such cap); it is not found by
 * meaning past that point. The cap keeps one enormous note from costing more
 * model time than a whole ordinary workspace.
 *
 * It was 12 (about 16,000 characters) until 2026-10-10, which cut a recorded
 * meeting off a little past its half-hour mark: the owner searched "leaving
 * the team" for a 51-minute call where someone talks about not doing their
 * role anymore, and that part of the transcript was never in the index. 48
 * covers about 65,000 characters, a call of an hour and a half.
 *
 * ## Tier, and what it is not
 *
 * The visibility a note had when it was written, `private` or `team` (a group
 * rule counts as private: narrower than everyone, and the safe side). It lets a
 * team member's query skip private passages so their few dozen candidates are
 * spent on notes they can open. It is never the access check — `canSee` runs on
 * every hit at search time — and an unknown visibility indexes nothing.
 */

import { extractFields } from "../indexer.js";
import { chunkText } from "../d1/project.js";
import { indexableText } from "../../encryption.js";
import { MEANING_MODEL, modelInput } from "./embed.js";

export const MEANING_PASSAGE_CHARS = 1_500;
export const MEANING_PASSAGE_OVERLAP = 150;
export const MEANING_MAX_PASSAGES = 48;

/** The tier one visibility's passages are written at, or `undefined`. */
export function meaningTierFor(visibility) {
  if (visibility === "team") return "team";
  if (visibility === "private") return "private";
  if (typeof visibility === "string" && visibility.startsWith("@")) return "private";
  return undefined;
}

async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * What one passage's fingerprint is made from: the model, and the exact text it is sent (title included). Two passages
 * with the same hash have the same fingerprint, so one already held is not made again.
 */
export function passageHash(text) {
  return sha256Hex(`${MEANING_MODEL}\n${modelInput(text)}`);
}

/**
 * The texts to fingerprint for one note, in passage order.
 *
 * Always at least one when the note has a title or any words, so a note with
 * only a title is still findable by what its title means. An empty file still
 * has a title (its file name, `extractFields`'s fallback), so it yields one.
 */
export function meaningPassages(path, content) {
  // An encrypted note is its title and nothing else, exactly as the word
  // index keeps it: no plaintext reaches an index we hold, and
  // no ciphertext either, which would embed as noise.
  const fields = extractFields(path, indexableText(typeof content === "string" ? content : ""));
  const title = typeof fields.title === "string" ? fields.title.trim() : "";
  const body = typeof fields.body === "string" ? fields.body.trim() : "";
  if (!title && !body) return [];
  const bodies = body ? chunkText(body, MEANING_PASSAGE_CHARS, MEANING_PASSAGE_OVERLAP) : [""];
  return bodies
    .slice(0, MEANING_MAX_PASSAGES)
    .map((part) => [title, part].filter((piece) => piece.length > 0).join("\n\n"));
}

/**
 * Notes ranked by their best passage, best first, without repeats.
 *
 * `matches` are the index's answers; scores are cosine similarity, higher
 * is closer. Ties fall to the path, so the order is stable.
 */
export function rankMeaningMatches(matches) {
  const best = new Map();
  for (const match of Array.isArray(matches) ? matches : []) {
    const seen = best.get(match.path);
    if (!seen || match.score > seen.score) best.set(match.path, match);
  }
  return [...best.values()].sort(
    (a, b) => b.score - a.score || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
  );
}
