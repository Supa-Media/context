/**
 * Tex's state files in a person's workspace, and the action that writes each (rule 3 of Tex's tool rules). The control
 * plane keeps only these names on a turn's record (`apps/convex/functions/agentTurns.ts`). Data only: Tex's own copy,
 * with what each holds, is Tex's copy in Supa-Media/tex.
 */
"use strict";

const TEX_STATE_FILES = Object.freeze([
  { file: "tex/heartbeat.md", action: "setting" },
  { file: "tex/attention.md", action: "setting" },
  { file: "tex/voice.md", action: "write" },
  { file: "tex/routines/", action: "write" },
  { file: "tex/about.md", action: "remember" },
].map(Object.freeze));

/** The state file a note path is, or null: `tex/routines/daily/x.md` is `tex/routines/`. */
function stateFileOf(path) {
  const clean = String(path ?? "").replace(/^\/+/, "");
  return TEX_STATE_FILES.find((entry) => (entry.file.endsWith("/") ? clean.startsWith(entry.file) : clean === entry.file)) ?? null;
}

module.exports = { TEX_STATE_FILES, stateFileOf };
