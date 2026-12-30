/** Put pictures in the ZIP through the same signed-in, note-scoped read as the console. */
import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { parseLinks, relativePath, type Link } from "@context/shared/src/links";
import { zipPath, type ZipEntry } from "./zip";

type ReadImage = (note: string, leaf: string) => Promise<Blob | null>;

function localImage(target: string): string | null {
  const leaf = target.trim().replace(/^(?:\.context\/assets\/images\/|\.images\/|\.\/)/, "");
  if (leaf.length > 512 || leaf.includes("..")) return null;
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

/** Only the exported copy gets local links. A rejected read leaves the original target intact. */
export async function withNoteImages(notes: readonly ZipEntry[], read: ReadImage, signal?: AbortSignal) {
  const folder = imagesFolder(notes);
  const pending = new Map<string, Set<string>>();
  const references = new Map<ZipEntry, (Link & { leaf: string })[]>();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  let until = Date.now() + 8;
  for (const note of notes) {
    if (signal && Date.now() >= until) {
      await new Promise(resolve => setTimeout(resolve, 0));
      signal.throwIfAborted();
      until = Date.now() + 8;
    }
    if (!isNotePath(note.path)) continue;
    const refs = [];
    const text = decoder.decode(note.bytes);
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
      pending.get(leaf)!.add(note.path);
    }
    if (refs.length) references.set(note, refs);
  }

  // One at a time so a large workspace doesn't fan out thousands of requests.
  // A note can be moved or become private between listing it and reading its picture.
  const images = new Map<string, ZipEntry>();
  const used = new Set<string>();
  for (const [leaf, paths] of pending) {
    for (const path of paths) {
      signal?.throwIfAborted();
      try {
        const picture = await read(path, leaf);
        if (!picture?.size || !picture.type.startsWith("image/")) continue;
        // Keep the ZIP extractable with a 255-byte filesystem component limit.
        const base = leaf.length > 240 || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])\./i.test(leaf)
          ? "image-" + (images.size + 1) + leaf.slice(leaf.lastIndexOf(".")) : leaf;
        let name = base;
        for (let n = 2; used.has(name.toLowerCase()); n += 1) name = n + "-" + base;
        images.set(leaf, { path: folder + "/" + name, bytes: new Uint8Array(await picture.arrayBuffer()) });
        used.add(name.toLowerCase());
        break;
      } catch {
        // Try the next readable note, then include this image in the missing count.
      }
    }
  }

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
