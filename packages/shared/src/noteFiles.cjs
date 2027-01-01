"use strict";
/**
 * A file attached to a message: how it is named in the note, and which kinds are kept (SUPA-290).
 *
 * The bytes live beside the pictures, in the note's opaque store (`IMAGE_PREFIX`), and the message names them:
 * `![[file-<hash>.pdf|Budget 2027.pdf]]`. The name before the bar is made from the file's bytes, and the one after it is
 * what the person called it. A file has no visibility of its own: it opens only through a note its reader may see that
 * names it, exactly as a picture does (`apps/mcp/src/notes/noteFiles.js`).
 *
 * Shared by the gateway, which stores and opens them, and the app, which attaches and draws them.
 */

/** The most one attached file may be: what a file's words are read at (`texContract/fileWords.cjs`). */
const MAX_NOTE_FILE_BYTES = 10 * 1024 * 1024;

/**
 * The most a PDF a write puts in a note may be (11 MB): linked and opened, not read for its words. Under 12 because one
 * answer in the control plane holds 16 MB and its bytes may be counted there as base64, a third more.
 */
const MAX_NOTE_PDF_BYTES = 11 * 1024 * 1024;

/**
 * The kinds kept: the type the app sends the bytes as, the ending they are stored under, and the endings a person's
 * file may have. Every one of them is a kind whose words a bot can read. Markdown and JSON are kept as plain text, so
 * an attached `notes.md` is never taken for a note.
 */
const NOTE_FILE_KINDS = Object.freeze([
  { type: "application/pdf", stored: "pdf", endings: ["pdf"] },
  { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", stored: "docx", endings: ["docx"] },
  { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", stored: "xlsx", endings: ["xlsx"] },
  { type: "application/vnd.ms-excel", stored: "xls", endings: ["xls"] },
  { type: "application/vnd.oasis.opendocument.text", stored: "odt", endings: ["odt"] },
  { type: "application/vnd.oasis.opendocument.spreadsheet", stored: "ods", endings: ["ods"] },
  { type: "text/csv", stored: "csv", endings: ["csv"] },
  { type: "text/tab-separated-values", stored: "tsv", endings: ["tsv"] },
  { type: "text/plain", stored: "txt", endings: ["txt", "md", "json", "log"] },
]);

/** The one shape a stored file's name has. */
const NOTE_FILE_LEAF = /^file-[0-9a-f]{32}\.(pdf|docx|xlsx|xls|odt|ods|csv|tsv|txt)$/;
/** The names a stored picture has: `upload-` from here and from an agent, `paste-` from the editor. */
const PICTURE_LEAF = /^(?:upload|paste)-[0-9a-f]{16,64}\.(?:png|jpe?g|gif|webp|heic|heif)$/;

/** The kind stored under `leaf`, or null for any other name. */
function noteFileKind(leaf) {
  const match = NOTE_FILE_LEAF.exec(typeof leaf === "string" ? leaf : "");
  return match === null ? null : NOTE_FILE_KINDS.find((kind) => kind.stored === match[1]) ?? null;
}

/** The kind a person's file is, by its name, or null for one that is not kept. */
function kindOfFileName(name) {
  const ending = /\.([A-Za-z0-9]+)$/.exec(typeof name === "string" ? name : "")?.[1]?.toLowerCase();
  return ending === undefined ? null : NOTE_FILE_KINDS.find((kind) => kind.endings.includes(ending)) ?? null;
}

/** A file's own name as an embed can carry it: one line, without the marks that would end it. */
function embedName(name) {
  const clean = String(name ?? "").replace(/[[\]|#^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replace(/\s+/g, " ").trim();
  if (clean.length <= 100) return clean;
  const dot = clean.lastIndexOf(".");
  const ending = dot > 0 && clean.length - dot <= 6 ? clean.slice(dot) : "";
  return `${clean.slice(0, 99 - ending.length)}…${ending}`;
}

/** The line a message carries for one attached file or picture. */
function noteFileEmbed(leaf, name) {
  const label = embedName(name);
  return label === "" ? `![[${leaf}]]` : `![[${leaf}|${label}]]`;
}

const EMBED_LINE = /^\s*!\[\[([^\]|\n]+)(?:\|([^\]\n]*))?\]\]\s*$/;

/** One line that is only an attached file or picture, `{ leaf, name, picture }`, or null for any other line. */
function attachedOn(line) {
  const match = EMBED_LINE.exec(line);
  if (match === null) return null;
  const leaf = match[1].trim();
  const picture = PICTURE_LEAF.test(leaf);
  if (!picture && noteFileKind(leaf) === null) return null;
  return { leaf, name: (match[2] ?? "").trim() || (picture ? "Picture" : "File"), picture };
}

/** Whether `line` opens or closes a fenced block of code, inside which an embed is only words. */
const FENCE = /^\s*(?:```|~~~)/;

/** A message's words without the lines that attach something, and what they attach, in order and once each. */
function splitAttached(text) {
  const files = [];
  const kept = [];
  let code = false;
  for (const line of String(text ?? "").split("\n")) {
    if (FENCE.test(line)) code = !code;
    const file = code ? null : attachedOn(line);
    if (file === null) kept.push(line);
    else if (!files.some((each) => each.leaf === file.leaf)) files.push(file);
  }
  return { text: files.length === 0 ? String(text ?? "") : kept.join("\n").replace(/\n{3,}/g, "\n\n").trim(), files };
}

module.exports = { MAX_NOTE_FILE_BYTES, MAX_NOTE_PDF_BYTES, NOTE_FILE_KINDS, noteFileKind, kindOfFileName, embedName, noteFileEmbed, attachedOn, splitAttached };
