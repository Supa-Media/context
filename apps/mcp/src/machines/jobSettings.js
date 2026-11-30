/**
 * How a job on a person's computer runs, from `@context-lc` `ai/production/computer-jobs.md`, so it changes without a
 * runner release (the owner, 2026-11-05: "i'd like to be able to change those properties on the fly without a new
 * update"):
 *
 *   claude_model          the model Claude Code runs on (`--model`)
 *   codex_model           the model Codex runs on (`--model`)
 *   after_answer_seconds  0-600: how long the tool may take to exit after its answer before what it left running is
 *                         stopped (`apps/machine-runner/src/drive.rs`)
 *   body                  the runner's system prompt; `{machine}`, `{job}` and `{part}` are filled in on the computer
 *
 * Each is sent only when set and valid; the runner keeps its built-in value for the rest.
 *
 * The gateway reads the note itself, exactly as `tex_setup` reads one for Tex (`tools/texSetup.js`): through Tex's
 * read-only setup door to the pin first, the caller's own reach there after (`orient/globalNote.js`
 * `readPinnedSetupNote`), so `canSee` at the reader's clearance decides it.
 */

import { readPinnedSetupNote } from "../orient/globalNote.js";
import { splitSetupNote } from "../orient/setupFront.js";
import { contextsFor } from "../context/identity.js";

export const COMPUTER_JOBS_PATH = "ai/production/computer-jobs.md";

const MODEL_NAME = /^[A-Za-z0-9][A-Za-z0-9._:/@-]{0,99}$/;
const MAX_PROMPT_CHARS = 8000;

/** The note's text as the settings an assignment carries (`machineProtocol.schema.json` `RunSettings`). */
export function computerJobSettingsOf(raw) {
  if (typeof raw !== "string") return {};
  const { front, body: rest } = splitSetupNote(raw);
  const data = front ?? {};
  const body = rest.trim();
  const settings = {};
  if (typeof data.claude_model === "string" && MODEL_NAME.test(data.claude_model)) settings.claudeModel = data.claude_model;
  if (typeof data.codex_model === "string" && MODEL_NAME.test(data.codex_model)) settings.codexModel = data.codex_model;
  if (typeof data.after_answer_seconds === "string" && /^\d{1,3}$/.test(data.after_answer_seconds) && Number(data.after_answer_seconds) <= 600) {
    settings.afterAnswerMs = Number(data.after_answer_seconds) * 1000;
  }
  if (body !== "" && body.length <= MAX_PROMPT_CHARS) settings.systemPrompt = body;
  return settings;
}

/** The settings for a job this caller starts, or `{}` when the note is absent, held back or unreadable. Never throws. */
export async function readComputerJobSettings(store, session) {
  try {
    // A store with no contexts of its own reads through the session's, as `tex_setup` lays them on.
    if (store.contexts === undefined) store.contexts = contextsFor(session);
    return (await readPinnedSetupNote(store, session, COMPUTER_JOBS_PATH, computerJobSettingsOf)) ?? {};
  } catch {
    return {};
  }
}
