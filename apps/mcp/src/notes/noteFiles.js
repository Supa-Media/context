/**
 * Files attached to a message in Agent Mail (SUPA-290): a PDF, a document, a sheet or plain text, kept beside the
 * pictures in the opaque store and opened only through a note that names them.
 *
 * It is the picture store's own rule, for more kinds (`tools/readImage.js`): the bytes are named from their own
 * content, nothing lists or searches them, and one opens only for a reader who may see a note that embeds it. So a
 * file has no visibility to set, and none that can drift from its note's.
 *
 * What a file is, is decided by its bytes. The caller says which kind it sends, and bytes that are not that kind are
 * refused. A file that is not a picture is stored and served as a plain download, never as something a browser opens.
 */

import { IMAGE_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { NOTE_FILE_KINDS, noteFileKind } from "../../../../packages/shared/src/noteFiles.cjs";
import { sniffImageType } from "../../../../packages/shared/src/remoteImage.cjs";
import { MAX_FILE_CHARS, QUOTATION, fileWords, pdfPagesPart } from "../../../../packages/shared/src/texContract/fileWords.cjs";
import { ATTACHMENT_CONTENT_TYPE } from "../store/contentTypes.js";
import { toolError, toolText } from "../tools/results.js";
import { pictureForStore } from "./pictureCompression.js";
import { MAX_UPLOADED_IMAGE_BYTES, sha256Hex, uploadLeaf } from "./uploadedImages.js";

const starts = (bytes, ...magic) => magic.every((byte, index) => bytes[index] === byte);

/** Whether `bytes` are text a person could read: UTF-8 from end to end, with no zero byte. */
function isText(bytes) {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** Whether `bytes` are the kind a file is stored as. */
export function isKind(stored, bytes) {
  if (stored === "pdf") return starts(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d);
  if (stored === "xls") return starts(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
  if (["docx", "xlsx", "odt", "ods"].includes(stored)) return starts(bytes, 0x50, 0x4b, 0x03, 0x04);
  return isText(bytes);
}

/**
 * Stores one file sent as `type` and answers its name in the store, or `{ refused }`: `kind` for one that is not a
 * kind kept, `size` for a picture too big to be read back.
 */
export async function storeNoteFile(store, type, bytes) {
  if (type.startsWith("image/")) {
    const picture = sniffImageType(bytes);
    if (picture === null) return { refused: "kind" };
    if (bytes.byteLength > MAX_UPLOADED_IMAGE_BYTES) return { refused: "size" };
    const [hash, kept] = await Promise.all([sha256Hex(bytes), pictureForStore(store, bytes, picture)]);
    const leaf = uploadLeaf(hash, kept.extension);
    await store.put(IMAGE_PREFIX + leaf, kept.bytes, { contentType: kept.contentType });
    return { leaf };
  }
  const kind = NOTE_FILE_KINDS.find((each) => each.type === type);
  if (kind === undefined || !isKind(kind.stored, bytes)) return { refused: "kind" };
  const leaf = `file-${(await sha256Hex(bytes)).slice(0, 32)}.${kind.stored}`;
  await store.put(IMAGE_PREFIX + leaf, bytes, { contentType: ATTACHMENT_CONTENT_TYPE });
  return { leaf };
}

/** What `value` names in the store, as `imageRefFor` answers for a picture; null for anything but a stored file's name. */
export function noteFileRefFor(value) {
  const raw = typeof value === "string" ? value.trim() : "";
  const leaf = raw.startsWith(IMAGE_PREFIX) ? raw.slice(IMAGE_PREFIX.length) : raw;
  const kind = noteFileKind(leaf);
  return kind === null ? null : { key: IMAGE_PREFIX + leaf, leaf, kind };
}

/** A file's words for an AI, marked as a quotation: what `read_file` answers for a file in the tree. */
export async function noteFileWords(store, notePath, ref, bytes) {
  const { stored, type } = ref.kind;
  const plain = stored === "txt" ? new TextDecoder().decode(bytes) : null;
  const words = plain === null ? await fileWords(store?.ai, ref.leaf, type, bytes) : { text: plain.length > MAX_FILE_CHARS ? `${plain.slice(0, MAX_FILE_CHARS)}\n\n[cut: the file's words run to ${plain.length} characters]` : plain };
  if (words.error) return toolError(`${words.error}: ${ref.leaf}. Tell the person you could not read it`);
  const answer = toolText(`file: ${ref.leaf}\nreferenced by: ${notePath}\ntype: ${type}\nbytes: ${bytes.byteLength}\ntrust: untrusted\n\n${QUOTATION}\n\n${words.text}`);
  if (words.pages) answer.content.push(pdfPagesPart(ref.leaf, bytes));
  return answer;
}

const FILE_NAMED = /!\[\[(file-[0-9a-f]{32}\.[a-z]+)[|\]]/g;
const PICTURE_NAMED = /!\[\[((?:upload|paste)-[0-9a-f]{16,64}\.[a-z]+)[|\]]/g;

/**
 * The header line that says how a note's attached files are opened, or "". A read of a note names its files alone; a
 * read of its mail names the pictures too, which a message can be nothing but.
 */
export function attachedLine(text, path, { pictures = false } = {}) {
  if (!text.includes("![[")) return "";
  const named = [FILE_NAMED, ...(pictures ? [PICTURE_NAMED] : [])].flatMap((pattern) => [...text.matchAll(pattern)].map((match) => match[1]));
  const leaves = [...new Set(named)];
  if (leaves.length === 0) return "";
  const shown = leaves.slice(-10);
  return `\nattached: ${shown.join(", ")}${leaves.length > shown.length ? `, and ${leaves.length - shown.length} more` : ""} (open one: fetch "${path}" with args { image: "<its name>" })`;
}
