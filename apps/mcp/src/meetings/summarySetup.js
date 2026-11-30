/**
 * The meeting summaries' setup note, `@context-lc ai/production/meeting-summaries.md` (the owner, 2026-10-17: "move
 * the prompt into a note for me"), read by the gateway itself: a summary is the gateway's job, not Tex's.
 *
 * It is read through the caller's own membership and clearance in the pinned workspace (`orient/globalNote.js`
 * `readPinnedNote`), opened only for that read, and only what a summary uses is taken (`summarize.js`
 * `summaryPrompts`):
 *
 *   models.main   the model a summary runs on (`summaryPrompts` keeps it only when the gateway can call it)
 *   body          the prompt, cut at its `## Write` and `## Check` headings
 *   version       the first 12 hex characters of the SHA-256 of the whole note, so a report says which setup wrote it
 *
 * A note that opens with no front matter, whose front matter is outside the small subset setups use
 * (`orient/setupFront.js`), that names no `models.main`, or whose body is empty or too long, is `null`, and the
 * summary uses its built-in words, exactly as if the note were missing. Nothing else in the note is checked.
 */

import { readPinnedNote } from "../orient/globalNote.js";
import { splitSetupNote } from "../orient/setupFront.js";

export const MEETING_SUMMARIES_SETUP_PATH = "ai/production/meeting-summaries.md";

const MAX_BODY_CHARS = 40_000;
const MAX_BODY_LINES = 1_000;

/** `{ model, prompt, version }`, or `null` when the note is not a setup. Never throws. */
export async function parseSummarySetup(raw) {
  try {
    if (typeof raw !== "string") return null;
    const { front, body } = splitSetupNote(raw);
    const models = front?.models;
    if (typeof models !== "object" || models === null || Array.isArray(models)) return null;
    if (typeof models.main !== "string" || models.main === "") return null;
    const prompt = body.trim();
    if (prompt === "" || prompt.length > MAX_BODY_CHARS || prompt.split(/\r?\n/).length > MAX_BODY_LINES) return null;
    return { model: models.main, prompt, version: await versionOf(raw) };
  } catch {
    return null;
  }
}

/**
 * The parsed setup, or `null` for every way it can be missing (absent, held back, unreachable, no pinned workspace,
 * not a setup). `openPinned` opens the pinned workspace and nothing else. Never throws.
 *
 * @param {{contexts: Array, openPinned: () => Promise<{session: object, store: object}>}} reach
 */
export async function readSummarySetup(reach) {
  try {
    return await readPinnedNote({ contexts: reach.contexts, openPinned: reach.openPinned, here: null }, MEETING_SUMMARIES_SETUP_PATH, parseSummarySetup);
  } catch {
    return null;
  }
}

async function versionOf(raw) {
  const digest = new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)));
  return Array.from(digest.subarray(0, 6), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
