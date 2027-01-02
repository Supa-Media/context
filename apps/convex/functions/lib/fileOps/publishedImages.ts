import { MAX_PUBLISHED_FILE_BYTES, PUBLISHED_FILE_LEAF, PUBLISHED_IMAGE_LEAF } from "@context/shared";
import { notFound } from "./errors";
import { readImage } from "./images";
import type { FileStore } from "./store";

/** How many different pictures one answer carries. */
export const MAX_PUBLISHED_IMAGES = 24;
/** One picture's bytes; a bigger one is left out. A pasted screenshot fits. */
export const MAX_PUBLISHED_IMAGE_BYTES = 2 * 1024 * 1024;
/** All pictures in one answer together, the homepage's whole site included. */
export const MAX_PUBLISHED_IMAGES_TOTAL = 4 * 1024 * 1024;
/**
 * What one website page's own pictures, its icon included, may come to. More
 * than the answers above because the router gives these an address each
 * (`infra/router/src/sitePictures.ts`). With a design's pictures beside them
 * the answer stays under Convex's 16 MiB as base64, and under the router's
 * `MAX_ANSWER`; raise them together.
 */
export const MAX_PAGE_IMAGES = 40;
export const MAX_PAGE_IMAGES_TOTAL = 7 * 1024 * 1024;

/** Only the internal website resolver selects the leaves. Keep the byte
 * budget inside the action so refused images never cross its boundary.
 * Four at a time bounds memory and keeps the original publication order. */
export async function publishedImageBatch(store: FileStore, leaves: readonly string[], forPage = false) {
  const most = forPage ? MAX_PAGE_IMAGES : MAX_PUBLISHED_IMAGES;
  const budget = forPage ? MAX_PAGE_IMAGES_TOTAL : MAX_PUBLISHED_IMAGES_TOTAL;
  const selected = [...new Set(leaves)].slice(0, most);
  const pictures: { leaf: string; bytes: ArrayBuffer }[] = [];
  let total = 0;
  for (let i = 0; i < selected.length && total < budget; i += 4) {
    const batch = await Promise.all(selected.slice(i, i + 4).map(async leaf => {
      if (!PUBLISHED_IMAGE_LEAF.test(leaf) || leaf.includes("..")) return null;
      const bytes = await readImage(store, leaf).catch(() => null);
      return bytes && bytes.byteLength <= MAX_PUBLISHED_IMAGE_BYTES ? { leaf, bytes } : null;
    }));
    for (const picture of batch) {
      if (!picture || total + picture.bytes.byteLength > budget) continue;
      total += picture.bytes.byteLength;
      pictures.push(picture);
    }
  }
  return pictures;
}

/** The one PDF a published page links, by its stored name (`websites/pageFile.ts` decides which). Never another kind of object, or a bigger one. */
export async function publishedFile(store: FileStore, leaf: string): Promise<ArrayBuffer> {
  if (!PUBLISHED_FILE_LEAF.test(leaf)) throw notFound();
  const bytes = await readImage(store, leaf);
  const isPdf = new TextDecoder("latin1").decode(bytes.slice(0, 5)) === "%PDF-";
  if (!isPdf || bytes.byteLength > MAX_PUBLISHED_FILE_BYTES) throw notFound();
  return bytes;
}
