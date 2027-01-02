/**
 * The pasted pictures a published page carries, `leaf → picture`, checked.
 *
 * Each arrives with the page, inline as a `data:` URL or as its address on the
 * page's own origin (`lib/websites/images.ts` in the control plane,
 * `infra/router/src/sitePictures.ts`). Only those two, of one
 * of the four types, under a stored leaf, are kept: any other address would
 * send the reader's browser somewhere a site never may. A dropped entry shows
 * as a missing picture.
 */

import { PUBLISHED_IMAGE_LEAF } from "../publishedImages";
import { SITE_PICTURE_ADDRESS } from "../siteDesign/html";
import { MAX_LINKED_PICTURES } from "../sitePictureAddress";

const PICTURE = /^data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/;

export type PublishedImages = Readonly<Record<string, string>>;

export const NO_PUBLISHED_IMAGES: PublishedImages = {};

export function publishedImages(value: unknown): PublishedImages {
  // Nothing inherited: a page may name a picture `constructor`.
  const kept: Record<string, string> = Object.create(null);
  if (typeof value !== "object" || value === null || Array.isArray(value)) return kept;
  for (const [leaf, url] of Object.entries(value).slice(0, MAX_LINKED_PICTURES)) {
    if (PUBLISHED_IMAGE_LEAF.test(leaf) && typeof url === "string" && (PICTURE.test(url) || SITE_PICTURE_ADDRESS.test(url))) kept[leaf] = url;
  }
  return kept;
}
