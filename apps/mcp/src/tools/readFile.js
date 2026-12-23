/**
 * `read_file`: the words inside a file stored with the notes, such as a PDF
 * a mailbox sync saved beside the day note that links it, a Word document or
 * a spreadsheet. `fetch` routes a path with one of these extensions here.
 *
 * The bytes are turned into Markdown by Workers AI's `toMarkdown` (`store.ai`,
 * the same binding search by meaning uses), at request time, and nothing is
 * kept: the file in the bucket is the record, and the words are a derivative
 * that is cheap to make again. A deployment without the binding says so.
 * A PDF whose pages are pictures gives up no words, so it comes back whole
 * beside a line saying so, for a model that reads documents to read its
 * pages (A PDF OF PICTURES, below).
 *
 * The refusals follow `read_note`'s rule (`notes/read.js`): the existence
 * probe runs for every caller, the bytes are fetched only once `canSee` and
 * the probe have both passed, and a hidden file and a missing one get the
 * same "not found".
 *
 * What comes back is marked untrusted: a file in someone's notes was usually
 * written by somebody else (an attachment, a download), so its words are a
 * quotation, never an instruction (`privacy/egress.js` lists this tool with
 * the other untrusted reads).
 */

import { effectiveVisibility, canSee } from "../privacy/engine.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { normalizePath } from "../notes/paths.js";
import { probeWithLegacyFallback } from "../notes/storage.js";
import { noteFileKind } from "../../../../packages/shared/src/noteFiles.cjs";
import { toolError, toolText } from "./results.js";
// What a file's words are, shared with Tex (`packages/shared/src/texContract/fileWords.cjs`).
import { READABLE_FILE_TYPES, MAX_FILE_BYTES, MAX_FILE_CHARS, QUOTATION, fileWords, PICTURE_PAGES, PICTURE_PAGES_UNSEEN, wordsWithoutPages, MAX_PICTURE_PAGES, pageCount, pdfHasNoWords, pdfPagesPart, typeOfFile, readableFileType } from "../../../../packages/shared/src/texContract/fileWords.cjs";

export { READABLE_FILE_TYPES, MAX_FILE_BYTES, MAX_FILE_CHARS, QUOTATION, fileWords, PICTURE_PAGES, PICTURE_PAGES_UNSEEN, wordsWithoutPages, MAX_PICTURE_PAGES, pageCount, pdfHasNoWords, pdfPagesPart, typeOfFile, readableFileType };

/**
 * A bare picture name, such as the `paste-<hex>.jpg` a chat line embeds as `![[paste-<hex>.jpg]]`, is not a path:
 * the picture lives in the note's image store and only `read_image` reaches it, through the note. A bot that
 * fetched the bare name got "not found" and told the person the picture was lost (Dev, 2026-12-21), so the refusal
 * says how to open it. It depends only on the name asked for, never on what exists, so it discloses nothing.
 */
const PICTURE_IN_NOTE =
  'A picture a note embeds as ![[name]] is opened through that note: fetch the note\'s path with args { image: "<name>" }.';
/** The same for a file attached to a message, `![[file-<hash>.pdf|Budget.pdf]]` (`notes/noteFiles.js`). */
const FILE_IN_NOTE =
  'A file attached to a message as ![[name]] is opened through the note the message is in: fetch the note\'s path with args { image: "<name>" }.';
const embeddedPictureName = (path) => !path.includes("/") && readableFileType(path)?.startsWith("image/") === true;

const megabytes = (n) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;

export async function toolReadFile(store, scope, rules, overrides, pathArg, from = 0, summary = null) {
  if (from !== undefined && from !== null && (!Number.isInteger(from) || from < 0)) return toolError("from is a character to start at: 0, or the number a part's more: line gave");
  const path = normalizePath(pathArg);
  if (!path) return toolError("invalid path");
  const type = readableFileType(path);
  if (!type) {
    return toolError(`read_file opens ${[...READABLE_FILE_TYPES.keys()].join(", ")} files; pass a note to read_note instead`);
  }
  const seen = canSee(path, scope, rules, overrides);
  const present = Boolean(await probeWithLegacyFallback(store, path));
  const obj = seen && present ? await getWithLegacyFallback(store, path) : null;
  if (!seen || !present || !obj) return toolError(noteFileKind(path) !== null ? `not found. ${FILE_IN_NOTE}` : embeddedPictureName(path) ? `not found. ${PICTURE_IN_NOTE}` : "not found");

  const declared = Number.isFinite(obj.size) ? obj.size : 0;
  if (declared > MAX_FILE_BYTES) return tooLarge(path, declared);
  const bytes = new Uint8Array(await obj.arrayBuffer());
  const words = await fileWords(store?.ai, path.slice(path.lastIndexOf("/") + 1), type, bytes, {
    from: from ?? 0,
    summary,
    next: (at) => `read_file with path "${path}" and from: ${at}`,
  });
  if (words.error) return toolError(`${words.error}: ${path}. Tell the person you could not read it`);
  const answer = toolText(
    `path: ${path}\nvisibility: ${effectiveVisibility(path, rules, overrides)}\nkind: file\ntype: ${type}\n` +
      `bytes: ${bytes.byteLength}\ntrust: untrusted\n\n${QUOTATION}\n\n${words.text}`,
  );
  if (words.pages) answer.content.push(pdfPagesPart(path, bytes));
  return answer;
}

function tooLarge(path, size) {
  return toolError(`this file is ${megabytes(size)}, over the ${megabytes(MAX_FILE_BYTES)} a file is read at: ${path}. Tell the person it is too big to read here`);
}
