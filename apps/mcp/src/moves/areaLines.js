/**
 * A project's `area:` line follows its area when the area's folder moves
 * (`docs/decisions/app-and-console/areas-as-seats.md`, "A project serves an area").
 *
 * The line names a folder, `area: areas/finance`, not a note, so the link
 * rewrite does not see it. It is still a reference, and the rule for those is
 * the same: it follows what it points at. Without this, renaming an area takes
 * every project off it without a word.
 *
 * An area is followed when its front note moved and kept its name
 * (`areas/finance/about.md` to `areas/money/about.md`). That is what a folder
 * move or rename does. Moving one note out of the folder is not moving the
 * area, so nothing else counts. An area folder with no front note is not
 * followed.
 *
 * Text in, text out, shared by both move engines: the gateway's
 * (`tools/moves/references.js`) and the control plane's
 * (`apps/convex/functions/lib/fileOps/references.ts`).
 */

import { FRONT_NOTES } from "../lists/grammar.js";

const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const AREA_LINE = /^(area[ \t]*:[ \t]*)(["']?)([^"'\r\n#]*?)\2([ \t]*(?:#.*)?)$/m;

const baseName = (path) => path.slice(path.lastIndexOf("/") + 1);

/** Whether `renames` moved any front note, so the front notes elsewhere may hold an `area:` line to follow. */
export function movesAFrontNote(renames) {
  for (const from of renames.keys()) if (FRONT_NOTES.includes(baseName(from))) return true;
  return false;
}

/** The front notes among `keys` an `area:` line can be in: read beside the link candidates when an area may have moved. */
export function areaLineCandidates(keys, renames) {
  if (!movesAFrontNote(renames)) return [];
  return keys.filter((key) => FRONT_NOTES.includes(baseName(key)));
}

/** The folders an `area:` line or a `works_in` entry is followed for (`folderMovedTo`): their front note moved and kept its name. */
export function movedAreaFolders(renames) {
  return movedAreas(renames).map((area) => area.from);
}

/** Where each moved area went: `{from, to, note}`, `note` its front note's new path. */
export function movedAreas(renames) {
  const areas = [];
  for (const from of renames.keys()) {
    const folder = from.slice(0, Math.max(0, from.lastIndexOf("/")));
    if (folder === "" || !FRONT_NOTES.includes(baseName(from))) continue;
    const moved = folderMovedTo(folder, renames);
    if (moved !== null) areas.push({ from: folder, to: moved.folder, note: moved.note });
  }
  return areas;
}

/** The area folders named in a note's front matter (`area:` line and `works_in` entries). */
export function namedAreas(text) {
  const named = new Set();
  if (typeof text !== "string") return named;
  const block = FRONT_MATTER.exec(text);
  if (block === null) return named;
  const area = AREA_LINE.exec(block[1]);
  if (area !== null) {
    const folder = area[3].trim().replace(/^\/+|\/+$/g, "");
    if (folder !== "" && !/^(true|false)$/i.test(folder)) named.add(folder);
  }
  const key = WORKS_IN_KEY.exec(block[1]);
  if (key !== null) {
    const inline = key[1].trim();
    const add = (entry) => {
      const at = entry.indexOf(" · ");
      const folder = (at === -1 ? entry : entry.slice(0, at)).trim().replace(/^\/+|\/+$/g, "");
      if (folder !== "") named.add(folder);
    };
    if (inline.startsWith("[") && inline.endsWith("]")) {
      for (const item of inline.slice(1, -1).split(",")) {
        const match = /^(\s*)(["']?)(.*?)\2(\s*)$/.exec(item);
        if (match) add(match[3]);
      }
    } else if (inline === "") {
      const lines = block[1].split("\n");
      const keyLine = block[1].slice(0, key.index).split("\n").length - 1;
      for (let at = keyLine + 1; at < lines.length; at += 1) {
        const item = LIST_ITEM.exec(lines[at].replace(/\r$/, ""));
        if (item === null) break;
        add(item[3]);
      }
    }
  }
  return named;
}

/** Where the folder `folder` went, if its front note moved with its name; otherwise null. */
function folderMovedTo(folder, renames) {
  for (const name of FRONT_NOTES) {
    const to = renames.get(`${folder}/${name}`);
    if (typeof to === "string" && to.endsWith(`/${name}`)) {
      const moved = to.slice(0, -(name.length + 1));
      return moved !== folder && moved !== "" ? { folder: moved, note: to } : null;
    }
  }
  return null;
}

/**
 * `text` with its front matter's `area:` line pointed at where its area went, or null when there is nothing to
 * change. `allow(destination)` is the referrer's privacy check on the area's moved front note: a line is never
 * pointed somewhere the note's own readers could not go (the link rewrite's rule).
 *
 * @param {string} text
 * @param {ReadonlyMap<string, string>} renames
 * @param {(destination: string) => boolean} [allow]
 * @returns {{ text: string, changed: number } | null}
 */
export function followAreaLine(text, renames, allow = () => true) {
  if (typeof text !== "string" || renames.size === 0) return null;
  const block = FRONT_MATTER.exec(text);
  if (block === null) return null;
  const line = AREA_LINE.exec(block[1]);
  if (line === null) return null;
  const [whole, lead, quote, value, tail] = line;
  const folder = value.trim().replace(/^\/+|\/+$/g, "");
  if (folder === "" || /^(true|false)$/i.test(folder)) return null;
  const moved = folderMovedTo(folder, renames);
  if (moved === null || !allow(moved.note)) return null;
  const start = block.index + block[0].indexOf(block[1]) + line.index;
  const replaced = `${lead}${quote}${moved.folder}${quote}${tail}`;
  return { text: text.slice(0, start) + replaced + text.slice(start + whole.length), changed: 1 };
}

const WORKS_IN_KEY = /^works_in[ \t]*:[ \t]*(.*)$/m;
const LIST_ITEM = /^([ \t]*-[ \t]*)(["']?)([^"'\r\n]*?)\2([ \t]*(?:#.*)?)$/;

/** One `works_in` entry (`areas/finance` or `areas/finance · 20%`) pointed at where its area went, or null. */
function followedEntry(entry, renames, allow) {
  const at = entry.indexOf(" · ");
  const area = (at === -1 ? entry : entry.slice(0, at)).trim().replace(/^\/+|\/+$/g, "");
  if (area === "") return null;
  const moved = folderMovedTo(area, renames);
  if (moved === null || !allow(moved.note)) return null;
  return moved.folder + (at === -1 ? "" : entry.slice(at));
}

/**
 * `text` with a bot card's `works_in` entries pointed at where their areas went, or null when none moved (a
 * bug report, Dec 2: after a move_folder of an area, the bots' cards still named the old folder, so orient stopped
 * listing the area as theirs). The list is written as the card writes it (`tools/notes/botSettings.js`): one `- ` line per
 * area, `"<area> · 20%"` with a cap; an inline `[a, b]` is followed too. Each entry follows its own area, the same rule
 * and the same privacy check as the `area:` line.
 *
 * @param {string} text
 * @param {ReadonlyMap<string, string>} renames
 * @param {(destination: string) => boolean} [allow]
 * @returns {{ text: string, changed: number } | null}
 */
export function followWorksIn(text, renames, allow = () => true) {
  if (typeof text !== "string" || renames.size === 0) return null;
  const block = FRONT_MATTER.exec(text);
  if (block === null) return null;
  const key = WORKS_IN_KEY.exec(block[1]);
  if (key === null) return null;
  const lines = block[1].split("\n");
  const keyLine = block[1].slice(0, key.index).split("\n").length - 1;
  let changed = 0;
  const inline = key[1].trim();
  if (inline.startsWith("[") && inline.endsWith("]")) {
    const items = inline.slice(1, -1).split(",").map((item) => {
      const match = /^(\s*)(["']?)(.*?)\2(\s*)$/.exec(item);
      const next = match ? followedEntry(match[3], renames, allow) : null;
      if (next === null) return item;
      changed += 1;
      return `${match[1]}${match[2]}${next}${match[2]}${match[4]}`;
    });
    if (changed > 0) lines[keyLine] = lines[keyLine].replace(inline, `[${items.join(",")}]`);
  } else if (inline === "") {
    for (let at = keyLine + 1; at < lines.length; at += 1) {
      const item = LIST_ITEM.exec(lines[at].replace(/\r$/, ""));
      if (item === null) break;
      const next = followedEntry(item[3], renames, allow);
      if (next === null) continue;
      const cr = lines[at].endsWith("\r") ? "\r" : "";
      lines[at] = `${item[1]}${item[2]}${next}${item[2]}${item[4]}${cr}`;
      changed += 1;
    }
  }
  if (changed === 0) return null;
  const start = block.index + block[0].indexOf(block[1]);
  return { text: text.slice(0, start) + lines.join("\n") + text.slice(start + block[1].length), changed };
}

/** A link rewrite's result (`rewriteLinks`) with the `area:` line and a card's `works_in` followed on top; null when none changed. */
export function withAreaLine(rewritten, text, renames, allow) {
  const area = followAreaLine(rewritten?.text ?? text, renames, allow);
  const afterArea = area?.text ?? rewritten?.text ?? text;
  const works = followWorksIn(afterArea, renames, allow);
  if (area === null && works === null) return rewritten;
  return { ...(rewritten ?? {}), text: works?.text ?? afterArea, changed: (rewritten?.changed ?? 0) + (area?.changed ?? 0) + (works?.changed ?? 0) };
}
