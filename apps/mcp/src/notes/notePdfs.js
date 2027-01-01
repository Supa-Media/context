/**
 * A PDF an agent puts in a note through `write`'s `images`, beside its pictures
 * (`docs/decisions/websites/page-files.md`).
 *
 * It is kept the way a file attached to a message is (`noteFiles.js`): in the
 * opaque store, named from its own bytes, opening only through a note that
 * names it. The note carries a link to it, `[the full list](file-<hash>.pdf)`,
 * and a page anyone can see opens that link for its visitors. It is never read
 * here, so a PDF too long or too big to be read can still be linked.
 */

import { MAX_NOTE_PDF_BYTES, embedName } from "../../../../packages/shared/src/noteFiles.cjs";
import { IMAGE_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { ATTACHMENT_CONTENT_TYPE } from "../store/contentTypes.js";

export { MAX_NOTE_PDF_BYTES };

const HEAD = "%PDF-";
/** Base64 of `HEAD`'s first bytes, whatever follows. */
const HEAD_BASE64 = "JVBERi";
const DATA_URI = /^data:[a-z0-9.+/-]*(?:;[a-z0-9=-]+)*;base64,/i;

export const isPdf = (bytes) => bytes.byteLength > HEAD.length && [...HEAD].every((char, index) => bytes[index] === char.charCodeAt(0));

/** Where a PDF with this SHA-256 is kept. */
export const pdfLeaf = (sha256) => `file-${sha256.slice(0, 32)}.pdf`;

/** What one prepared PDF is to `storeNoteImages`. */
export const pdfEntry = (name, sha256, bytes) => ({ name, pdf: true, leaf: pdfLeaf(sha256), key: IMAGE_PREFIX + pdfLeaf(sha256), bytes, contentType: ATTACHMENT_CONTENT_TYPE });

/**
 * The bytes of `images[].data` when it is a PDF: `{ bytes }`, `{ error }`, or null for anything else. Decoded a piece
 * at a time, since a request already holds the whole of it as text.
 */
export function pdfFromData(data) {
  const start = DATA_URI.exec(data.slice(0, 200))?.[0].length ?? 0;
  if (!data.startsWith(HEAD_BASE64, start)) return null;
  const tooBig = { error: `the PDF is larger than ${MAX_NOTE_PDF_BYTES} bytes` };
  if (data.length - start > Math.ceil(MAX_NOTE_PDF_BYTES / 3) * 4 + 1024) return tooBig;
  const broken = { error: "data must be the whole PDF as base64" };
  const text = /\s/.test(data) ? data.slice(start).replace(/\s+/g, "") : start === 0 ? data : data.slice(start);
  const padding = text.endsWith("==") ? 2 : text.endsWith("=") ? 1 : 0;
  const bytes = new Uint8Array(Math.floor(((text.length - padding) * 3) / 4));
  if (bytes.byteLength > MAX_NOTE_PDF_BYTES) return tooBig;
  const PIECE = 0x10000;
  let at = 0;
  try {
    for (let from = 0; from < text.length; from += PIECE) {
      const binary = atob(text.slice(from, from + PIECE));
      for (let index = 0; index < binary.length; index += 1) bytes[at++] = binary.charCodeAt(index);
    }
  } catch {
    return broken;
  }
  return at === bytes.byteLength && isPdf(bytes) ? { bytes } : broken;
}

/** `content` with every link or embed of the PDF's own name pointed at its stored copy, and one added at the end when there is none. */
export function linkPdf(content, name, leaf) {
  const spelled = [...new Set([name, encodeURI(name), encodeURIComponent(name)])].map((each) => each.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  const inline = new RegExp(`\\]\\(\\s*<?(?:\\./)?(?:${spelled})>?\\s*\\)`, "g");
  const wiki = new RegExp(`\\[\\[(?:${spelled})(?=[|\\]])`, "g");
  const label = embedName(name) || "PDF";
  const next = content.replace(inline, `](${leaf})`).replace(wiki, (_, at, whole) => `[[${leaf}${whole[at + _.length] === "|" ? "" : `|${label}`}`);
  if (next !== content || content.includes(leaf)) return next;
  return `${next.replace(/\s*$/, "")}${next.trim() ? "\n\n" : ""}[${label}](${leaf})\n`;
}
