/**
 * A note opened and its front matter changed, through the read and write tools at the connection's own clearance.
 * Areas and Bots both keep their settings in front matter, so what reads and writes it belongs to neither
 * (`docs/decisions/app-and-console/areas-apart.md`).
 */

import { setNoteProperty } from "../../lists/setProperty.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";

/** A tool answer's words. */
export const textOf = (result) => (result?.content ?? []).map((part) => part.text ?? "").join("\n");

/** A note as this connection reads it: `{path, etag, body}`, `{missing}` when it is not there for it, or `{error}`. */
export async function openNote(store, scope, rules, overrides, path) {
  const result = await toolReadNote(store, scope, rules, overrides, path);
  const text = textOf(result);
  if (result.isError) {
    if (/^(not found|no note)/i.test(text) || /not found/i.test(text)) return { missing: true };
    return { error: text };
  }
  const split = text.indexOf("\n\n");
  const header = split === -1 ? text : text.slice(0, split);
  const body = split === -1 ? "" : text.slice(split + 2);
  const etag = /^etag:\s*(\S+)/m.exec(header)?.[1];
  return { path, etag, body };
}

/** Applies `[key, value]` changes to one note (made when `create`), with one retry on a concurrent edit. */
export async function change(store, scope, rules, overrides, path, changes, { create = false, images } = {}) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const opened = await openNote(store, scope, rules, overrides, path);
    if (opened.error) return { error: `${path}: ${opened.error}. Check the area's path with orient { area }, then try again.` };
    if (opened.missing && !create) return { error: `${path} isn't there, or this connection can't see it. Check the area with orient { area }, or pass create: true to make a sub-area.` };
    let text = opened.missing ? "" : opened.body;
    for (const [key, value] of changes) {
      const next = setNoteProperty(text, key, value);
      if (next.error) return { error: `${path}: ${next.error}. Fix that note's front matter with write, then try again.` };
      text = next.text;
    }
    if (!opened.missing && text === opened.body) return { unchanged: true };
    const written = await toolWriteNote(store, scope, rules, overrides, { path, content: text, ...(opened.etag ? { expected_etag: opened.etag } : {}), ...(images ? { images } : {}) });
    if (written.isError && textOf(written).startsWith("conflict") && attempt === 0) continue;
    if (written.isError) return { error: `${path}: ${textOf(written)}. Read the note, then try again.` };
    return { wrote: true, created: opened.missing === true };
  }
  return { error: `${path} kept changing, so nothing more was written. Wait a moment, then try again.` };
}
