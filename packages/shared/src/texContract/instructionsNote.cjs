/**
 * How a person's own Tex talks to them, kept as a note in their Tex store: `tex/instructions.md` (the Tex/Context split,
 * 2026-11-30; Architect: a note in the person's `tex/` folder, as `tex/heartbeat.md` and the other settings notes are,
 * read and written through the Tex-store door with the note's etag as a compare-and-set).
 *
 *     ---
 *     updates: planOnly
 *     before: |
 *       Be friendly. ...
 *     ---
 *     Answer in French.
 *     Use no emoji.
 *
 * The body is the instructions, in the person's own words. `updates` is the progress-updates level (absent: normal).
 * `before` is the one undo copy: the text before the last change, set only when the body changes, kept as a block
 * scalar so no line of it can end the front matter. Group chats keep theirs elsewhere; nobody's personal instructions
 * reach a group.
 *
 * The parser never loses text: a note whose front matter does not close, or holds anything this file did not write, is
 * read whole as instructions.
 */
"use strict";

const { readNote, writeNote } = require("./settingsNotes.cjs");

/** Where a person's instructions live, in their own Tex store. */
const INSTRUCTIONS_PATH = "tex/instructions.md";
/** The most the instructions may hold, as one custom-instructions box does. */
const MAX_INSTRUCTIONS = 1_500;
/** Put after instructions cut to `MAX_INSTRUCTIONS` for a prompt, so the cut is visible. */
const TRUNCATED_MARK = "\n[cut: longer than 1,500 characters]";
const TEX_UPDATES = Object.freeze(["off", "planOnly", "normal"]);

/** Every quick pick: its id, a label, the family one line of which a text holds, and the line it writes. */
const QUICK_PICKS = Object.freeze(
  [
    ["professional", "Professional", "tone", "Be professional. Write with polish and precision, courteous and to the point, the way a trusted advisor texts a client. Skip small talk and slang."],
    ["friendly", "Friendly", "tone", "Be friendly. Sound warm and relaxed, like a good friend who happens to know the answer. Keep it natural and kind."],
    ["candid", "Candid", "tone", "Be candid. Say plainly what you think, including when it is not what they hoped to hear. Stay kind, and give your reasons briefly."],
    ["quirky", "Quirky", "tone", "Be quirky. Let some playfulness and an odd turn of phrase show now and then. Never let it get in the way of the answer."],
    ["efficient", "Efficient", "tone", "Be efficient. Give the answer and stop: no greeting, no recap, no sign-off, no filler. Stay polite, but keep every word working."],
    ["nerdy", "Nerdy", "tone", "Be nerdy. Enjoy the details and share the interesting why behind things when it helps. Lead with the answer, then the fun part."],
    ["cynical", "Cynical", "tone", "Be a little cynical. Keep a dry wit and a light touch of sarcasm. Still give the practical answer straight."],
    ["warmth_more", "More warmth", "warmth", "Be warmer: show that you care."],
    ["warmth_less", "Less warmth", "warmth", "Keep it neutral and skip the reassurance."],
    ["enthusiasm_more", "More enthusiasm", "enthusiasm", "Be upbeat and energetic."],
    ["enthusiasm_less", "Less enthusiasm", "enthusiasm", "Stay calm and matter-of-fact, with no exclamation marks."],
    ["emoji_more", "More emoji", "emoji", "Use emoji freely where they fit."],
    ["emoji_less", "Less emoji", "emoji", "Use emoji sparingly."],
    ["emoji_none", "No emoji", "emoji", "Use no emoji."],
    ["short", "Short answers", "length", "Keep answers short: the answer and nothing more."],
    ["detailed", "Detailed answers", "length", "Give detailed answers: the reasons, the options and the next step."],
    ["one_bubble", "One bubble", "bubbles", "Send each answer as one text, with no blank lines."],
    ["humor_more", "More humor", "humor", "Joke more when it fits."],
    ["humor_less", "Less humor", "humor", "Joke rarely."],
    ["humor_none", "No humor", "humor", "No jokes."],
  ].map(([id, label, family, line]) => Object.freeze({ id, label, family, line })),
);

const tidy = (text) =>
  String(text ?? "")
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "")
    .join("\n");

/** The whole note read as instructions, for a note this file cannot read as its own. */
const whole = (raw) => ({ instructions: tidy(raw), broken: true });

/**
 * `{ instructions, updates?, before?, broken? }` from a note's text. `instructions` is "" for none. `broken` says the
 * front matter could not be read, and the whole text was taken as the instructions.
 */
function parseInstructionsNote(text) {
  const raw = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = raw.split("\n");
  if (lines[0]?.trimEnd() !== "---") return { instructions: tidy(raw) };
  // The closing fence starts its line: an indented "---" is a line of the undo copy.
  const close = lines.findIndex((line, i) => i > 0 && line.trimEnd() === "---");
  if (close === -1) return whole(raw);
  const out = { instructions: tidy(lines.slice(close + 1).join("\n")) };
  for (let i = 1; i < close; i++) {
    const line = lines[i];
    if (line.trim() === "") continue;
    const updates = /^updates:\s*(\S+)\s*$/.exec(line);
    if (updates && TEX_UPDATES.includes(updates[1])) {
      out.updates = updates[1];
      continue;
    }
    if (/^before:\s*\|\s*$/.test(line)) {
      const kept = [];
      while (i + 1 < close && (lines[i + 1].startsWith("  ") || lines[i + 1] === "")) kept.push(lines[++i].slice(2));
      out.before = tidy(kept.join("\n"));
      continue;
    }
    if (/^before:\s*""\s*$/.test(line)) {
      out.before = "";
      continue;
    }
    return whole(raw);
  }
  return out;
}

/** The note's text for `{ instructions, updates?, before? }`. A note with nothing set is "". */
function formatInstructionsNote({ instructions = "", updates, before } = {}) {
  const body = tidy(instructions);
  const front = [];
  if (updates !== undefined && updates !== "normal" && TEX_UPDATES.includes(updates)) front.push(`updates: ${updates}`);
  if (typeof before === "string") {
    const kept = tidy(before);
    if (kept === "") front.push('before: ""');
    else front.push("before: |", ...kept.split("\n").map((line) => `  ${line}`));
  }
  // A body whose first line is "---" would read as front matter: an empty one goes first.
  if (front.length === 0) return body === "" ? "" : body.split("\n")[0] === "---" ? `---\n---\n${body}\n` : `${body}\n`;
  return `---\n${front.join("\n")}\n---\n${body === "" ? "" : `${body}\n`}`;
}

/**
 * `kept` with `change` applied (`{ pick } | { add } | { remove } | { replace } | { clear: true } | { undo: true }`):
 * the `{ instructions, before? }` to keep, or `{ refused }`. Text past `MAX_INSTRUCTIONS` and a pick nobody made are
 * refused whole, never cut short. `before` changes only when the body does.
 */
function applyInstructionsChange(kept, change) {
  const now = tidy(kept?.instructions ?? "");
  const before = kept?.before;
  if (change?.undo === true) {
    if (before === undefined) return { refused: "nothing_to_undo" };
    return { instructions: tidy(before), before: now };
  }
  let next;
  if (change?.pick !== undefined) {
    const pick = QUICK_PICKS.find((entry) => entry.id === change.pick);
    if (pick === undefined) return { refused: "bad_request" };
    const family = new Set(QUICK_PICKS.filter((entry) => entry.family === pick.family).map((entry) => entry.line));
    next = [...now.split("\n").filter((line) => !family.has(line.trim())), pick.line].join("\n");
  } else if (typeof change?.add === "string") next = `${now}\n${change.add}`;
  else if (typeof change?.remove === "string") {
    const gone = tidy(change.remove);
    next = now.split("\n").filter((line) => line.trim() !== gone).join("\n");
  } else if (typeof change?.replace === "string") next = change.replace;
  else if (change?.clear === true) next = "";
  else return { refused: "bad_request" };
  const text = tidy(next);
  if (text.length > MAX_INSTRUCTIONS) return { refused: "too_long" };
  if (text === now) return { instructions: now, ...(before !== undefined ? { before } : {}) };
  return { instructions: text, before: now };
}

/** The instructions as a prompt carries them: at most `MAX_INSTRUCTIONS`, with `TRUNCATED_MARK` when cut. */
function instructionsForPrompt(instructions) {
  const text = tidy(instructions);
  return text.length <= MAX_INSTRUCTIONS ? text : `${text.slice(0, MAX_INSTRUCTIONS)}${TRUNCATED_MARK}`;
}

/**
 * The person's instructions read through `call` (the tool door, as `settingsNotes.cjs` reads `tex/heartbeat.md`):
 * `{ found: true, etag, instructions, updates?, before? }`, or `{ found: false }` when there is no note yet (or it could
 * not be read), so a caller falls back to the copy it already holds and instructions never silently disappear.
 */
async function readInstructions(call) {
  const read = await readNote(call, INSTRUCTIONS_PATH);
  if (read === null) return { found: false };
  return { found: true, etag: read.etag, ...parseInstructionsNote(read.note) };
}

/**
 * `change` applied to the note and written back with the etag it was read at, so a change made meanwhile (by a text
 * to Tex, or another page) is refused as `changed` rather than overwritten. With no note yet, `fallback` (the copy
 * the caller already holds) is the text the change applies to, and the note is created. Answers
 * `{ ok: true, instructions }` or `{ ok: false, error }`.
 */
async function setInstructions(call, change, fallback = "") {
  const read = await readInstructions(call);
  const kept = read.found ? read : { instructions: tidy(fallback) };
  const next = applyInstructionsChange(kept, change);
  if (next.refused) return { ok: false, error: next.refused };
  if (read.found && next.instructions === kept.instructions && next.before === kept.before) return { ok: true, instructions: next.instructions };
  const content = formatInstructionsNote({ instructions: next.instructions, updates: kept.updates, before: next.before });
  const written = await writeNote(call, INSTRUCTIONS_PATH, content, read.found ? read.etag : null);
  return written.ok ? { ok: true, instructions: next.instructions } : written;
}

/**
 * The note made from a copy the caller holds (the control plane's, until the import is done), create-only: a note
 * that is there already is never changed. Answers one outcome to count, never the text: `created`, `skipped` (a note
 * is there), `empty` (no copy to make one from) or `error`.
 */
async function importInstructions(call, copy) {
  const text = tidy(copy);
  if (text === "") return "empty";
  if (text.length > MAX_INSTRUCTIONS) return "error";
  if ((await readInstructions(call)).found) return "skipped";
  // No etag: the gateway refuses a write over a note that is there, so a read that failed is never an overwrite.
  const written = await writeNote(call, INSTRUCTIONS_PATH, formatInstructionsNote({ instructions: text }), null);
  return written.ok ? "created" : "error";
}

module.exports = {
  INSTRUCTIONS_PATH,
  MAX_INSTRUCTIONS,
  TRUNCATED_MARK,
  TEX_UPDATES,
  QUICK_PICKS,
  parseInstructionsNote,
  formatInstructionsNote,
  applyInstructionsChange,
  instructionsForPrompt,
  readInstructions,
  setInstructions,
  importInstructions,
};
