/**
 * The pictures in a picked folder, made into pictures Context can draw.
 *
 * A folder from another app keeps its pictures as files and points at them by
 * path: `![plan](../attachments/plan.png)`. Context draws only the pictures in
 * its own store, which a note names by leaf (`paste-<hash>.webp`), so an
 * import that kept the file and the path showed "Image not found". Every
 * picture a note names is therefore stored the way a paste is, compressed
 * first, and the note is pointed at it before it uploads. Every reader of a
 * note's pictures (the app, shared links, AI tools, the download) then has it.
 *
 * A picture stays a file in its folder too when no note draws it, or when
 * anything in the folder still names it in a form not rewritten here (front
 * matter, HTML, an Obsidian canvas), so no reference is left pointing at nothing.
 */

import { codeRanges, dirOf, normalizeSegments, safeDecode, splitAnchor } from "@context/shared/src/links";
import { PASTE_IMAGE_EXTENSIONS, pasteImageLeafOf } from "@context/shared/src/pasteImage";
import {
  compressPastedPicture,
  type PictureEncoder,
} from "../console/files/fileBrowser/compressPastedPicture";
import { MAX_VAULT_FILE_BYTES, type PlannedVaultFile, type VaultPlan } from "./vaultImport";

const isNote = (file: PlannedVaultFile): boolean => file.contentType.startsWith("text/markdown");
const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** A Mac writes `é` in a file name as two characters and a note writes it as one, so names are compared composed. */
const composed = (value: string): string => value.normalize("NFC");

/** The pictures a folder holds, by path and by name. */
export interface PictureIndex {
  paths: ReadonlyMap<string, string>;
  /** By composed, lower-case name: each path, and the same path composed and in lower case behind a `/`. */
  byName: ReadonlyMap<string, readonly { path: string; ending: string }[]>;
}

export function pictureIndex(files: readonly PlannedVaultFile[]): PictureIndex {
  const paths = files.filter((file) => PASTE_IMAGE_EXTENSIONS.has(file.contentType)).map((file) => file.path);
  const byName = new Map<string, { path: string; ending: string }[]>();
  for (const path of paths) {
    const ending = `/${composed(path).toLowerCase()}`;
    const same = byName.get(basename(ending));
    if (same === undefined) byName.set(basename(ending), [{ path, ending }]);
    else same.push({ path, ending });
  }
  return { paths: new Map(paths.map((path) => [composed(path), path])), byName };
}

/**
 * The picture in the folder that `target` names from `notePath`, or `null`.
 * Beside the note first, then from the top of the folder, then by the end of
 * its path, which is how Obsidian writes one. A name two pictures share is a
 * guess, and is left as it was written.
 */
function pictureAt(target: string, notePath: string, pictures: PictureIndex): string | null {
  const { file } = splitAnchor(target.trim());
  for (const written of new Set([file, safeDecode(file)])) {
    const parts = written.split("/");
    for (const base of [dirOf(notePath), ""]) {
      const path = pictures.paths.get(composed(normalizeSegments([...base.split("/"), ...parts])?.join("/") ?? ""));
      if (path !== undefined) return path;
    }
    const ending = `/${composed(written).toLowerCase()}`;
    let only: string | null = null;
    for (const named of pictures.byName.get(basename(ending)) ?? []) {
      if (!named.ending.endsWith(ending)) continue;
      if (only !== null) return null;
      only = named.path;
    }
    if (only !== null) return only;
  }
  return null;
}

interface PictureMention {
  path: string;
  /** The span to replace, and what goes there around the picture's leaf. */
  from: number;
  to: number;
  write: (leaf: string) => string;
}

const EXTENSION = String.raw`\.(?:png|jpe?g|gif|webp|hei[cf])`;
/**
 * `(target "title")`. Looser than a link elsewhere: a file name may hold spaces and parentheses, as `plan (1).png`
 * does. `insideOneLink` then refuses a target that ran past its own link into the words after it.
 */
const TITLE = String.raw`(?:"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\([^()\n]*\)|=\d*x\d*)`;
const TARGET = String.raw`\(\s*<?([^\n#]{0,400}?${EXTENSION})(?:#[^\s)>]*)?>?(?:\s+${TITLE})?\s*\)`;
const WIKI = String.raw`\[\[([^[\]|\n]+?)(\\?\|[^[\]\n]*)?\]\]`;
const INLINE = String.raw`\[([^[\]\n]*)\]${TARGET}`;

function insideOneLink(target: string): boolean {
  let depth = 0;
  for (const character of target) {
    if (character === "(") depth += 1;
    if (character === ")") depth -= 1;
    if (depth < 0) return false;
  }
  return depth === 0 && !target.includes("](");
}

/** Every place `text` names a picture in the folder in a form this can point at its stored copy. */
export function pictureMentions(text: string, notePath: string, pictures: PictureIndex): PictureMention[] {
  // A drawing's file map is data in the shape of links.
  if (pictures.paths.size === 0 || /\.excalidraw\.md$/i.test(notePath)) return [];
  const found: PictureMention[] = [];
  const front = /^\uFEFF?---\r?\n[\s\S]*?\n---[ \t]*(?:\r?\n|$)/.exec(text)?.[0].length ?? 0;
  const code = codeRanges(text);
  const pattern = new RegExp(`(!?)(?:${WIKI}|${INLINE})`, "gi");
  const around = new RegExp(String.raw`\]${TARGET}`, "iy");
  pattern.lastIndex = front;
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const [whole, bang, wiki, alias, label, inline] = match;
    const from = match.index;
    const target = wiki ?? inline ?? "";
    const path =
      text[from - 1] === "\\" ||
      !insideOneLink(target) || code.some(([start, end]) => from >= start && from < end)
        ? null
        : pictureAt(target, notePath, pictures);
    if (path === null) {
      // The loose target may have run over the start of another one.
      pattern.lastIndex = from + bang!.length + 1;
      continue;
    }
    const to = from + whole.length;
    if (bang === "!") {
      const write = (leaf: string) => (wiki === undefined ? `![${label}](${leaf})` : `![[${leaf}${alias ?? ""}]]`);
      // `[![small](a.png)](a.png)` opened the picture at full size. The picture itself is drawn, so the link goes.
      around.lastIndex = to;
      const outer = text[from - 1] === "[" ? around.exec(text) : null;
      const full = outer === null || !insideOneLink(outer[1]!) ? null : pictureAt(outer[1]!, notePath, pictures);
      if (full !== null) {
        found.push({ path: full, from: from - 1, to: around.lastIndex, write });
        pattern.lastIndex = around.lastIndex;
      } else {
        found.push({ path, from, to, write });
      }
      continue;
    }
    // A link in a sentence keeps its words, with the picture drawn after them. A table and a `key:: value` line are data.
    const start = text.lastIndexOf("\n", from) + 1;
    const end = text.indexOf("\n", to);
    const line = text.slice(start, from) + text.slice(to, end === -1 ? undefined : end);
    if (/\||::/.test(line)) continue;
    const words = wiki === undefined ? label! : (alias?.replace(/^\\?\|/, "") ?? wiki);
    found.push({ path, from, to, write: (leaf) => `${words} ![[${leaf}]]`.trimStart() });
  }
  return found;
}

/** `text` with every whole escape decoded; a window may start in the middle of one. */
const decoded = (text: string): string => text.replace(/(?:%[0-9a-f]{2})+/gi, safeDecode);

/** The pictures in `wanted` (by composed, lower-case name) that `text` still mentions in any form. */
function stillNamed(text: string, wanted: ReadonlyMap<string, readonly string[]>): string[] {
  const found: string[] = [];
  for (const match of text.matchAll(new RegExp(EXTENSION, "gi"))) {
    const end = match.index + match[0].length;
    const before = text.slice(Math.max(0, end - 300), end);
    for (const written of new Set([before, decoded(before)])) {
      const name = composed(written).toLowerCase();
      for (let at = 0; at < name.length; at += 1) found.push(...(wanted.get(name.slice(at)) ?? []));
    }
  }
  return found;
}

/** `text` with every picture it names pointed at its stored copy. */
export function pointAtStored(
  text: string,
  mentions: readonly PictureMention[],
  leaves: ReadonlyMap<string, string>,
): string {
  let out = "";
  let cursor = 0;
  for (const mention of mentions) {
    const leaf = leaves.get(mention.path);
    if (leaf === undefined) continue;
    out += text.slice(cursor, mention.from) + mention.write(leaf);
    cursor = mention.to;
  }
  return out + text.slice(cursor);
}

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** A note's words, or `null` where the bytes are not UTF-8: writing those back would change them. */
function wordsIn(bytes: ArrayBuffer): string | null {
  try {
    return new TextDecoder("utf-8", { ignoreBOM: true, fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * `plan` with its notes' pictures ready to store, and the notes pointed at them.
 *
 * A picture is compressed once, and those exact bytes are kept (in a `Blob`,
 * which a browser can put on disk) and sent: a second pass could answer with
 * others, and the note would name a picture that was never stored. The leaves
 * are part of the plan's fingerprint, and `vaultPlanForStrategy` sends
 * pictures before notes, so an import resumed by a browser that compresses
 * differently never leaves a note without its picture either.
 */
export async function planVaultPictures(plan: VaultPlan, encoder?: PictureEncoder): Promise<VaultPlan> {
  const pictures = pictureIndex(plan.files);
  if (pictures.paths.size === 0) return plan;

  const drawn = new Set<string>();
  const naming = new Set<string>();
  for (const file of plan.files) {
    if (!isNote(file)) continue;
    const text = wordsIn(await file.read());
    for (const mention of text === null ? [] : pictureMentions(text, file.path, pictures)) {
      drawn.add(mention.path);
      naming.add(file.path);
    }
  }

  const leaves = new Map<string, string>();
  const stored = new Map<string, PlannedVaultFile>();
  const wanted = new Map<string, string[]>();
  for (const file of plan.files) {
    if (!drawn.has(file.path) || file.size === 0) continue;
    const picture = await compressPastedPicture({ bytes: await file.read(), contentType: file.contentType }, encoder);
    const leaf = pasteImageLeafOf(await sha256Hex(picture.bytes), picture.contentType);
    if (leaf === null) continue;
    const kept = new Blob([picture.bytes]);
    leaves.set(file.path, leaf);
    stored.set(file.path, { ...file, leaf, contentType: picture.contentType, size: kept.size, read: () => kept.arrayBuffer() });
    const name = composed(basename(file.path)).toLowerCase();
    wanted.set(name, [...(wanted.get(name) ?? []), file.path]);
  }
  if (stored.size === 0) return plan;

  const alsoFiles = new Set<string>();
  const others: PlannedVaultFile[] = [];
  for (const file of plan.files) {
    if (stored.has(file.path)) continue;
    let sent = file;
    let left: string | null = null;
    if (naming.has(file.path)) {
      // A file that changed or went since it was picked fails to read, and the import pauses. Never an empty note.
      const pointed = async (put?: () => string): Promise<string> => {
        const text = wordsIn(await file.read());
        if (text === null) throw new Error("That note changed while it was being imported.");
        const mentions = pictureMentions(text, file.path, pictures);
        return pointAtStored(text, put ? mentions.map((mention) => ({ ...mention, write: put })) : mentions, leaves);
      };
      const encoded = async () => new TextEncoder().encode(await pointed()).buffer as ArrayBuffer;
      const size = (await encoded()).byteLength;
      if (size <= MAX_VAULT_FILE_BYTES) {
        sent = { ...file, size, read: encoded };
        left = await pointed(() => "");
      }
    }
    others.push(sent);
    if (isNote(file) || /\.(?:canvas|html?|csv|json)$/i.test(file.path)) {
      left ??= new TextDecoder().decode(await file.read());
      for (const path of stillNamed(left, wanted)) alsoFiles.add(path);
    }
  }
  const files = plan.files.filter((file) => alsoFiles.has(file.path)).concat([...stored.values()], others);
  return { ...plan, files, totalBytes: files.reduce((total, file) => total + file.size, 0) };
}
