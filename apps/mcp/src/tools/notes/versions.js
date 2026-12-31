/**
 * A note's recent versions: `read_note { path, versions: true }` lists them, `read_note { path, version }` reads one,
 * and `write_note { path, restore }` puts one back (Billy and Grok Bot, 2026-11-30, after a tool save wiped a
 * 64-line note to 13 lines and nothing could show what it had said).
 *
 * The versions are the ones the note's editing history already keeps (`@context/collaboration` `noteVersions`): its
 * last saves, rebuilt from the markers its state keeps. Nothing new is stored. A store that keeps its own (a computer,
 * `store/macStore.js`) lists them through `store.noteVersions`: each with its length, and its text once it is asked for.
 *
 * Who may do what is decided exactly as for the note itself: every call reads the note through `toolReadNote` first,
 * so a note this caller may not see is "not found" in the same words, and a restore is a save through `toolWriteNote`,
 * with its write access, privacy, audit and conflict check, against the version just read. A restore is itself a new
 * version, so it can be undone the same way. A restore keeps the note's comments and mail as they are now: only the
 * text above them goes back, and one that would take out a comment's anchor is refused, as a part write is.
 */

import { noteVersions, supported as collaborationSupported } from "@context/collaboration";
import { isEncryptedNote } from "../../encryption.js";
import { noteStructure } from "../../notes/sections.js";
import { toolError, toolText } from "../results.js";
import { botsTotalRefusal } from "../botsTotalGuard.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

const COMMENT_ANCHOR = /<!--\/?c:[A-Za-z0-9_-]+-->/g;
const NONE = "this note keeps no earlier versions yet: nothing has changed it since its editing history started.";

/** The note as read for this caller, its current etag and the versions its history keeps, or `{ error }`. */
async function versionsFor(store, scope, rules, overrides, path) {
  const read = await toolReadNote(store, scope, rules, overrides, path);
  if (read.isError) return { error: read };
  const opened = read.opened;
  const header = read.content?.[0]?.text ?? "";
  if (!opened || typeof opened.text !== "string" || opened.encrypted || isEncryptedNote(opened.text)) {
    return { error: toolError("this note's versions cannot be read here: an encrypted note is read and restored in the app.") };
  }
  if (/^kind: drawing$/m.test(header)) return { error: toolError("a drawing's versions are not read here: open it in the app.") };
  if (!store.noteVersions && !collaborationSupported(store)) return { error: toolError(NONE) };
  const found = store.noteVersions ? await store.noteVersions(opened.path ?? path) : await noteVersions(store, opened.path ?? path).catch(() => null);
  if (!found || found.versions.length === 0) return { error: toolError(NONE) };
  return { read, opened, current: /^etag: (\S+)$/m.exec(header)?.[1], versions: found.versions };
}

const lineCount = (text) => text.split("\n").filter((line) => line.trim() !== "").length;
const when = (at) => (Number.isFinite(at) ? new Date(at).toISOString().replace(/\.\d{3}Z$/, "Z") : "time not kept");

const sized = (version) => ({ lines: version.lines ?? lineCount(version.text), characters: version.characters ?? version.text.length });
const withText = async (version) => (typeof version?.text === "string" || !version ? version : { ...version, text: await version.read() });

function byEtag(versions, etag) {
  const wanted = typeof etag === "string" ? etag.trim().replace(/;part(?:#[0-9a-f]{8})?$/, "").replace(/^@[^:]+:/, "") : "";
  return versions.find((version) => version.etag === wanted || version.revision === wanted) ?? null;
}

/** `read_note { path, versions: true }`: the versions, newest first. */
export async function toolListNoteVersions(store, scope, rules, overrides, args) {
  const found = await versionsFor(store, scope, rules, overrides, args.path);
  if (found.error) return found.error;
  const lines = found.versions.map(
    (version) => `- ${version.etag} · ${when(version.at)} · ${sized(version).lines} lines · ${sized(version).characters} characters${version.current ? " · current" : ""}`,
  );
  return toolText(
    [
      `path: ${found.opened.path ?? args.path}`,
      `versions: ${found.versions.length}, newest first`,
      "",
      ...lines,
      "",
      'Read one with read_note { path, version: "<etag>" }; put one back with write_note { path, restore: "<etag>" }.',
    ].join("\n"),
  );
}

/** `read_note { path, version }`: one version's text. */
export async function toolReadNoteVersion(store, scope, rules, overrides, args) {
  const found = await versionsFor(store, scope, rules, overrides, args.path);
  if (found.error) return found.error;
  const version = await withText(byEtag(found.versions, args.version));
  if (!version) return toolError("no such version of this note: list them with versions: true and copy one's etag.");
  return toolText(
    [
      `path: ${found.opened.path ?? args.path}`,
      `version: ${version.etag}${version.current ? " (current)" : ""}`,
      `saved: ${when(version.at)}`,
      `lines: ${lineCount(version.text)}`,
      "",
      version.text,
    ].join("\n"),
  );
}

/**
 * The version's own text, with the note's comments and mail as they are now: each block where the version had one of
 * its kind, wherever in the note that was, and one the version did not have yet at the end.
 */
export function restoredText(versionText, currentText) {
  const now = noteStructure(currentText);
  const waiting = now.machine.map((block) => ({ info: block.info, lines: now.lines.slice(block.start - 1, block.end) }));
  const old = noteStructure(versionText);
  const out = [];
  let from = 0;
  for (const block of old.machine) {
    out.push(...old.lines.slice(from, block.start - 1));
    from = block.end;
    const at = waiting.findIndex((each) => each.info === block.info);
    if (at !== -1) out.push(...waiting.splice(at, 1)[0].lines);
    // The note has no such block now: it goes, and the blank lines under it with it.
    else while (from < old.lines.length && old.lines[from].trim() === "") from++;
  }
  out.push(...old.lines.slice(from));
  const text = out.join("\n");
  if (waiting.length === 0) return text;
  return `${text.replace(/\n+$/, "")}\n\n${waiting.map((each) => each.lines.join("\n")).join("\n\n")}\n`;
}

/** `write_note { path, restore }`: put one version back, as a new save. */
export async function toolRestoreNoteVersion(store, scope, rules, overrides, args, options = {}) {
  if (typeof args.restore !== "string" || args.restore.trim() === "") return toolError("restore is a version's etag: list them with read_note { path, versions: true }.");
  const capRefusal = botsTotalRefusal(store, [args.path]);
  if (capRefusal) return toolError(capRefusal);
  if (args.content !== undefined || args.section !== undefined || args.edits !== undefined) return toolError("restore takes only path: leave content, section and edits out.");
  const found = await versionsFor(store, scope, rules, overrides, args.path);
  if (found.error) return found.error;
  const version = await withText(byEtag(found.versions, args.restore));
  if (!version) return toolError("no such version of this note: list them with read_note { path, versions: true } and copy one's etag.");
  if (version.current) return toolError("that is the note's current version: nothing to restore.");
  const content = restoredText(version.text, found.opened.text);
  if (content === found.opened.text) return toolError("nothing would change: the note already says that.");
  // As a part write: a restore never leaves a comment's thread without the words it is on (`writePart.js`).
  if ((content.match(COMMENT_ANCHOR) ?? []).length < (found.opened.text.match(COMMENT_ANCHOR) ?? []).length) {
    return toolError("refused: that version is from before a comment the note has now, and restoring it would leave the comment's thread hanging. Nothing was written; resolve the comment first, or read the version and copy back what you need with edits.");
  }
  const { restore: _restore, expected_etag: _etag, replace: _replace, ...rest } = args;
  const written = await toolWriteNote(store, scope, rules, overrides, { ...rest, content, expected_etag: found.current }, options);
  if (written.isError) return written;
  const said = written.content?.map((part) => part.text ?? "").join("\n") ?? "";
  return { ...written, content: [{ type: "text", text: `restored ${version.etag} (saved ${when(version.at)}, ${lineCount(version.text)} lines) as a new version.\n${said}` }] };
}
