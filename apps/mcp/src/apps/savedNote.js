import { normalizePath } from "../../../../packages/shared/src/texContract/notePath.cjs";

/** `write_note` calls that change no text of the note or sheet they name. */
const NOT_A_SAVE = ["comment", "mail", "site", "upload"];

/** The path of the note or sheet a finished tool call saved the text of, or null: for an app's work behind a save (`editHooks.js` `toolSaved`). */
export function savedNote({ name, args, result }) {
  if (name !== "write_note" || !result || result.isError) return null;
  if (NOT_A_SAVE.some((key) => args?.[key] !== undefined)) return null;
  const path = normalizePath(args?.path);
  return typeof path === "string" ? path : null;
}
