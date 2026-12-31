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
 * A picture no note names stays a file in its folder, so nothing is dropped.
 */

import { dirOf, normalizeSegments, parseLinks, safeDecode, splitAnchor } from "@context/shared/src/links";
import { PASTE_IMAGE_EXTENSIONS, pasteImageLeafOf } from "@context/shared/src/pasteImage";
import {
  compressPastedPicture,
  type PictureEncoder,
  type PictureForEncoding,
} from "../console/files/fileBrowser/compressPastedPicture";
import { MAX_VAULT_FILE_BYTES, type PlannedVaultFile, type VaultPlan } from "./vaultImport";

const isNote = (file: PlannedVaultFile): boolean => file.contentType.startsWith("text/markdown");
const basename = (path: string): string => path.slice(path.lastIndexOf("/") + 1);

/** A Mac writes `é` in a file name as two characters and a note writes it as one, so names are compared composed. */
const composed = (value: string): string => value.normalize("NFC");

/** The pictures a folder holds, by path and by name. */
export interface PictureIndex {
  paths: ReadonlyMap<string, string>;
  byName: ReadonlyMap<string, readonly string[]>;
}

export function pictureIndex(files: readonly PlannedVaultFile[]): PictureIndex {
  const paths = files.filter((file) => PASTE_IMAGE_EXTENSIONS.has(file.contentType)).map((file) => file.path);
  const byName = new Map<string, string[]>();
  for (const path of paths) {
    const name = composed(basename(path)).toLowerCase();
    byName.set(name, [...(byName.get(name) ?? []), path]);
  }
  return { paths: new Map(paths.map((path) => [composed(path), path])), byName };
}

/**
 * The picture in the folder that `target` names from `notePath`, or `null`.
 * Beside the note first, then from the top of the folder, then by its name
 * alone, which is how Obsidian writes one. A name two pictures share is a
 * guess, and is left as it was written.
 */
function pictureAt(target: string, notePath: string, pictures: PictureIndex): string | null {
  const { file } = splitAnchor(target.trim());
  for (const written of new Set([file, safeDecode(file)])) {
    if (written === "") continue;
    const parts = written.split("/");
    for (const base of [dirOf(notePath), ""]) {
      const path = pictures.paths.get(composed(normalizeSegments([...base.split("/"), ...parts])?.join("/") ?? ""));
      if (path !== undefined) return path;
    }
    const named = parts.length === 1 ? pictures.byName.get(composed(written).toLowerCase()) : undefined;
    if (named?.length === 1) return named[0]!;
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

/** Every place `text` names a picture in the folder, outside code. */
export function pictureMentions(text: string, notePath: string, pictures: PictureIndex): PictureMention[] {
  if (pictures.paths.size === 0) return [];
  const found: PictureMention[] = [];
  let past = 0;
  for (const link of parseLinks(text)) {
    const path = pictureAt(link.target, notePath, pictures);
    if (path === null) continue;
    const wiki = link.kind === "wiki";
    // `<`, a title and `>` go too: the editor's embed is a bare target.
    const open = wiki ? link.start - 2 : text.lastIndexOf("](", link.start) + 1;
    const close = wiki ? text.indexOf("]]", link.end) + 2 : closingParen(text, link.end);
    const labelFrom = wiki ? open : text.lastIndexOf("[", open - 1);
    if (labelFrom < past) continue;
    past = close;
    // Read off the text: in `[![a](b)](c)` the link's label starts at the outer bracket, and its picture is an embed.
    if (link.embed || (!wiki && text[labelFrom - 1] === "!")) {
      found.push(
        wiki
          ? { path, from: link.start, to: link.end, write: (leaf) => leaf }
          : { path, from: open, to: close, write: (leaf) => `(${leaf})` },
      );
      continue;
    }
    // A link to a picture had a file to open. Its words stay, and the picture is drawn with them.
    const label = wiki ? text.slice(link.start, close - 2).split("|").at(-1)! : text.slice(labelFrom + 1, open - 1);
    found.push({ path, from: labelFrom, to: close, write: (leaf) => `${label} ![[${leaf}]]`.trimStart() });
  }
  return found;
}

/** Just past the `)` of the inline link whose target ends at `from`: a `>` and a title may come first. */
function closingParen(text: string, from: number): number {
  const tail = />?\s*(?:"[^"\n]*"|'[^'\n]*')?\)/y;
  tail.lastIndex = from;
  return tail.exec(text) === null ? from : tail.lastIndex;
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

/**
 * `plan` with its notes' pictures ready to store, and the notes pointed at them.
 *
 * Everything is read once here, one file at a time, and again when it uploads:
 * only names and sizes are kept, so a large folder is never held in memory.
 * The leaves are part of the plan's fingerprint, so a browser that compresses
 * a picture differently starts a new import and never resumes into one whose
 * notes name pictures it did not store.
 */
export async function planVaultPictures(plan: VaultPlan, encoder?: PictureEncoder): Promise<VaultPlan> {
  const pictures = pictureIndex(plan.files);
  if (pictures.paths.size === 0) return plan;

  const read = async (file: PlannedVaultFile): Promise<string> =>
    new TextDecoder("utf-8", { ignoreBOM: true }).decode(await file.read());
  const wanted = new Set<string>();
  const naming = new Set<string>();
  for (const file of plan.files) {
    if (!isNote(file)) continue;
    for (const mention of pictureMentions(await read(file), file.path, pictures)) {
      wanted.add(mention.path);
      naming.add(file.path);
    }
  }
  if (wanted.size === 0) return plan;

  const leaves = new Map<string, string>();
  const stored = new Map<string, PlannedVaultFile>();
  for (const file of plan.files) {
    if (!wanted.has(file.path) || file.size === 0) continue;
    const compressed = async (): Promise<PictureForEncoding> =>
      await compressPastedPicture({ bytes: await file.read(), contentType: file.contentType }, encoder);
    const picture = await compressed();
    const leaf = pasteImageLeafOf(await sha256Hex(picture.bytes), picture.contentType);
    if (leaf === null) continue;
    leaves.set(file.path, leaf);
    stored.set(file.path, {
      ...file,
      leaf,
      contentType: picture.contentType,
      size: picture.bytes.byteLength,
      read: async () => (await compressed()).bytes,
    });
  }

  const files: PlannedVaultFile[] = [];
  for (const file of plan.files) {
    const picture = stored.get(file.path);
    if (picture !== undefined || !naming.has(file.path)) {
      files.push(picture ?? file);
      continue;
    }
    const pointed = async (): Promise<ArrayBuffer> => {
      const text = await read(file);
      const bytes = new TextEncoder().encode(pointAtStored(text, pictureMentions(text, file.path, pictures), leaves));
      return bytes.buffer as ArrayBuffer;
    };
    const size = (await pointed()).byteLength;
    files.push(size > MAX_VAULT_FILE_BYTES ? file : { ...file, size, read: pointed });
  }
  return { ...plan, files, totalBytes: files.reduce((total, file) => total + file.size, 0) };
}
