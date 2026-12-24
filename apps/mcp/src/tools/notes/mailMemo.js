/**
 * `write { action: "mail", path, args: { read_only: true } }`: makes a note's mail a memo, read-only for everyone but
 * its area's owner and delegate, or opens it again with `false` (`docs/decisions/note-mail.md`, "A memo"). It sets the
 * note's `read_only:` property through the ordinary save, whose memo gate (`mail/memo.js`) is what refuses anyone else,
 * so the app's properties and a hand edit are held to the same rule.
 */

import { toolError, toolText } from "../results.js";
import { parseRead } from "./comment.js";
import { toolReadNote } from "./read.js";
import { toolWriteNote } from "./write.js";
import { setNoteProperty } from "../../lists/setProperty.js";
import { memoPosters } from "../../mail/memo.js";
import memoMail from "../../../../../packages/shared/src/memoMail.cjs";

const { FLAG, isReadOnly, postersWords } = memoMail;

export async function toolSetMailMemo(store, scope, rules, overrides, args, on) {
  if (typeof on !== "boolean") return toolError("mail.read_only is true (only the area's owner or the bot acting for them may post) or false (anyone who can edit may)");
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const read = await toolReadNote(store, scope, rules, overrides, args.path);
    if (read?.isError) return read;
    const parsed = parseRead(read);
    if (!parsed || !parsed.fields.etag) return toolError("this note cannot carry mail: pick a plain Markdown note, or write one first");
    const path = parsed.fields.path;
    const posters = await memoPosters(store, path);
    const said = `only ${postersWords(posters)} can post`;
    if (isReadOnly(parsed.body) === on) return toolText(`mail: ${path} is ${on ? `already read-only; ${said}` : "already open to anyone who can edit it"}`);
    const changed = setNoteProperty(parsed.body, FLAG, on ? "true" : null);
    if (changed.error) return toolError(`${path}: ${changed.error}. Fix its front matter with write, then try again`);
    const written = await toolWriteNote(store, scope, rules, overrides, {
      path,
      content: changed.text,
      expected_etag: parsed.fields.etag,
      summary: on ? "made this mail read-only" : "opened this mail to replies",
    });
    if (written?.isError && /^conflict:/.test(written?.content?.[0]?.text ?? "") && attempt === 0) continue;
    if (written?.isError) return written;
    return toolText(`${written.content[0].text}\nmail: ${on ? `read-only now; ${said}, everyone else reads` : "open again; anyone who can edit it may post"}`);
  }
  return toolError("conflict: note kept changing; try again");
}
