/** Put pictures in the ZIP through the same signed-in, note-scoped read as the console. */
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { parseLinks, relativePath, type Link } from "@context/shared/src/links";
import { zipPath, type ZipEntry } from "./zip";

type ReadImage = (note: string, leaf: string, signal: AbortSignal) => Promise<Blob | null>;

const NOTE_PDF = /^file-[0-9a-f]{32}\.pdf$/;

/** What was read is the kind its name says: a picture, or for a PDF's name, a PDF. */
async function isNamedKind(leaf: string, file: Blob): Promise<boolean> {
  if (!NOTE_PDF.test(leaf)) return file.type.startsWith("image/");
  return new TextDecoder().decode(await file.slice(0, 5).arrayBuffer()) === "%PDF-";
}

function localImage(target: string): string | null {
  const leaf = target.trim().replace(/^(?:\.context\/assets\/images\/|\.images\/|\.\/)/, "");
  if (leaf.length > 512 || leaf.includes("..")) return null;
  // A PDF an agent put in a note (`docs/decisions/websites/page-files.md`): the whole workspace leaves with its person.
  const pdf = leaf.split("#")[0]; // `#page=2` is where it opens
  if (NOTE_PDF.test(pdf)) return pdf;
  return /^[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|gif|webp|heic|heif)$/i.test(leaf) ? leaf : null;
}

/** Bare image and favicon fields also name local files. Keep quotes and line endings intact. */
function linksIn(text: string): Link[] {
  const links = parseLinks(text);
  if (!/^---\r?\n/.test(text)) return links;
  const end = /\n---\r?$/m.exec(text);
  if (!end) return links;
  const fields = /^(?:image|favicon)[ \t]*:(.*)$/gim;
  for (const match of text.slice(0, end.index).matchAll(fields)) {
    const target = match[1].trim().replace(/^(["'])(.*)\1$/, "$2").trim();
    if (!target || !localImage(target)) continue;
    const start = match.index + match[0].lastIndexOf(target);
    links.push({ kind: "inline", embed: true, target, start, end: start + target.length });
  }
  return links.sort((a, b) => a.start - b.start);
}

/**
 * Mirror uploadedImages.js for local assets in page fields and website source.
 * Collect these without rewriting the original code or an example in a note.
 */
function* pagePictures(text: string) {
  const fields = /^[ \t]*(?:photos?|image|cover|map|avatar(?:-dark)?|drawing(?:-dark)?)[ \t]*:(.*)$/gim;
  for (const match of text.matchAll(fields)) {
    for (const item of match[1].split(",")) yield item.trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  for (const match of text.matchAll(/\bsrc\s*=\s*(["'])([^"'\r\n]+)\1/gi)) yield match[2];
  for (const match of text.matchAll(/\burl\(\s*(["']?)([^\s"')]+)\1\s*\)/gi)) yield match[2];
}

/** Never overwrite an existing folder, even on case-insensitive disks. */
function imagesFolder(notes: readonly ZipEntry[]): string {
  const roots = new Set(notes.map(note => zipPath(note.path).split("/")[0].toLowerCase()));
  let name = "Images";
  for (let i = 2; roots.has(name.toLowerCase()); i += 1) name = "Images-" + i;
  return name;
}

// Bound the whole read, including token acquisition, fallback notes and response body.
// The race also releases a worker if an underlying operation ignores cancellation.
async function imageBytes(
  leaf: string, paths: Set<string>, read: ReadImage, signal: AbortSignal | undefined, timeout: number,
): Promise<Uint8Array | null> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  const stopped = new Promise<null>(resolve => {
    controller.signal.addEventListener("abort", () => resolve(null), { once: true });
  });
  signal?.addEventListener("abort", stop);
  const deadline = setTimeout(stop, timeout);
  const attempt = async () => {
    for (const path of paths) {
      if (controller.signal.aborted) break;
      try {
        const picture = await read(path, leaf, controller.signal);
        if (controller.signal.aborted) break;
        if (picture?.size && (await isNamedKind(leaf, picture))) return new Uint8Array(await picture.arrayBuffer());
      } catch {
        // A note can disappear or become private. Try the next visible reference.
      }
    }
    return null;
  };
  try {
    return await Promise.race([attempt(), stopped]);
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener("abort", stop);
  }
}

export type ImageSources = Map<string, Set<string>>;

/** Only use paths and references from notes returned by the permission-filtered read. */
export function indexImages(pending: ImageSources, path: string, text: string) {
  if (!isNotePath(path)) return [];
  const refs = [];
  const leaves = new Set<string>();
  for (const target of pagePictures(text)) {
    const leaf = localImage(target);
    if (leaf) leaves.add(leaf);
  }
  for (const link of linksIn(text)) {
    const leaf = localImage(link.target);
    if (!leaf) continue;
    refs.push({ ...link, leaf });
    leaves.add(leaf);
  }
  for (const leaf of leaves) {
    if (!pending.has(leaf)) pending.set(leaf, new Set());
    // A missing logo can appear on every page. Bound fallback reads as well as elapsed time.
    const paths = pending.get(leaf)!;
    if (paths.size < 4) paths.add(path);
  }
  return refs;
}

export async function collectImages(
  pending: ImageSources, read: ReadImage, signal?: AbortSignal,
  report?: (words: string) => void, timeout = 30_000, folder = "Images",
) {
  signal?.throwIfAborted();
  const collected = new Map<string, Uint8Array>();
  const queue = pending.entries();
  let done = 0;
  const update = () => report?.(`Collecting ${done.toLocaleString("en-US")} of ${pending.size.toLocaleString("en-US")} ${pending.size === 1 ? "image" : "images"}`);
  if (pending.size) update();
  async function worker() {
    for (const [leaf, paths] of queue) {
      signal?.throwIfAborted();
      const bytes = await imageBytes(leaf, paths, read, signal, timeout);
      signal?.throwIfAborted();
      if (bytes) collected.set(leaf, bytes);
      done++;
      update();
    }
  }
  await Promise.all(Array.from({ length: Math.min(4, pending.size) }, worker));

  // Allocate collision-free names in note order, independent of request timing.
  const images = new Map<string, ZipEntry>();
  const used = new Set<string>();
  for (const leaf of pending.keys()) {
    const bytes = collected.get(leaf);
    if (!bytes) continue;
    const base = leaf.length > 240 || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(leaf)
      ? "image-" + (images.size + 1) + leaf.slice(leaf.lastIndexOf(".")) : leaf;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n += 1) name = n + "-" + base;
    images.set(leaf, { path: folder + "/" + name, bytes });
    used.add(name.toLowerCase());
  }

  return images;
}

/** Only the exported copy gets local links. A rejected read leaves the original target intact. */
export async function withNoteImages(notes: readonly ZipEntry[], read: ReadImage, signal?: AbortSignal,
  report?: (words: string) => void, timeout = 30_000,
) {
  const folder = imagesFolder(notes);
  const pending = new Map<string, Set<string>>();
  const references = new Map<ZipEntry, (Link & { leaf: string })[]>();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let until = Date.now() + 8;
  let scanned = 0;
  for (const note of notes) {
    if (signal && Date.now() >= until) {
      report?.(`Checked ${scanned.toLocaleString("en-US")} of ${notes.length.toLocaleString("en-US")} files for images`);
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      until = Date.now() + 8;
    }
    scanned++;
    if (!isNotePath(note.path)) continue;
    const refs = indexImages(pending, note.path, decoder.decode(note.bytes));
    if (refs.length) references.set(note, refs);
  }
  const images = await collectImages(pending, read, signal, report, timeout, folder);
  const entries = notes.map(note => {
    const refs = references.get(note);
    if (!refs) return note;
    const path = zipPath(note.path);
    const dir = path.substring(0, path.lastIndexOf("/"));
    const text = decoder.decode(note.bytes);
    let from = 0;
    let local = "";
    for (const ref of refs) {
      const image = images.get(ref.leaf);
      if (!image || ref.start < from) continue;
      local += text.slice(from, ref.start) + (ref.kind === "wiki" ? image.path : relativePath(dir, image.path));
      from = ref.end;
    }
    return from ? { ...note, bytes: new TextEncoder().encode(local + text.slice(from)) } : note;
  });
  return { entries: [...entries, ...images.values()], missed: pending.size - images.size };
}
