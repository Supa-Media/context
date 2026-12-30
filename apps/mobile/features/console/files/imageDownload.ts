/** Put pictures in the ZIP through the same signed-in, note-scoped read as the console. */
import { parseLinks, relativePath, type Link } from "@context/shared/src/links";
import { zipPath, type ZipEntry } from "./zip";

type ReadImage = (note: string, leaf: string) => Promise<Blob | null>;

function localImage(target: string): string | null {
  const leaf = target.trim().replace(/^(?:\.context\/assets\/images\/|\.images\/|\.\/)/, "");
  if (leaf.length > 200 || leaf.includes("..")) return null;
  return /^[a-z0-9][a-z0-9._-]*\.(?:png|jpe?g|gif|webp|heic|heif)$/i.test(leaf) ? leaf : null;
}

/** Never overwrite an existing folder, even on case-insensitive disks. */
function imagesFolder(notes: readonly ZipEntry[]): string {
  const roots = new Set(notes.map(note => zipPath(note.path).split("/")[0].toLowerCase()));
  let name = "Images";
  for (let i = 2; roots.has(name.toLowerCase()); i += 1) name = "Images-" + i;
  return name;
}

/** Only the exported copy gets local links. A rejected read leaves the original target intact. */
export async function withNoteImages(notes: readonly ZipEntry[], read: ReadImage) {
  const folder = imagesFolder(notes);
  const pending = new Map<string, Set<string>>();
  const references = new Map<ZipEntry, (Link & { leaf: string })[]>();
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true });
  for (const note of notes) {
    if (!/\.md$/i.test(note.path)) continue;
    const refs = [];
    for (const link of parseLinks(decoder.decode(note.bytes))) {
      const leaf = localImage(link.target);
      if (!leaf) continue;
      refs.push({ ...link, leaf });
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
      try {
        const picture = await read(path, leaf);
        if (!picture?.size || !picture.type.startsWith("image/")) continue;
        let name = leaf;
        for (let n = 2; used.has(name.toLowerCase()); n += 1) name = n + "-" + leaf;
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
