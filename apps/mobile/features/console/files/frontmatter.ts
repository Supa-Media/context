/**
 * Frontmatter, for showing rather than for editing.
 *
 * A captured note arrives with a YAML block at the top — `captured:`,
 * `source:`, `trust:`, sometimes a dozen more lines — and the editor renders
 * the file through a plain `TextInput`, so on a phone that block *is* the first
 * screen. The note itself starts below the fold. Obsidian answers this with a
 * collapsed Properties row; this module is the reading half of that answer.
 *
 * Three things about it are deliberate.
 *
 * **It never writes.** There is no serializer and no "tidy the YAML" pass
 * here, and that is the whole safety argument. (The Properties panel changes
 * one line at a time through `setNoteProperty` in `apps/mcp/src/lists/`,
 * which refuses any change that would not read back as written — see
 * `noteEditor/propertyEdit.ts`.) Plain files stay canonical
 * (see `CLAUDE.md`), the buffer in the editor is the file, and a display-only
 * reader cannot corrupt a document it half-understands. The parser below is a
 * long way short of YAML — no anchors, no block scalars, no flow maps — and a
 * reader that is wrong about a line merely shows that line oddly. A *writer*
 * that was wrong about the same line would rewrite somebody's note into
 * something they did not type.
 *
 * **The boundary is decided in one place.** `splitNote` does not look for
 * fences itself; it asks `stripFrontmatter` — the parser the share viewer has
 * always used — where the body starts, and takes the frontmatter to be exactly
 * the prefix that was removed. A second implementation here would be a second
 * opinion about the same bytes, and the day the two disagreed the disagreement
 * would land in a file we wrote back to the customer's bucket.
 *
 * **The round trip is by construction, not by care.** `frontmatter + body` is
 * `source` for every input, because `frontmatter` is defined as
 * `source.slice(0, source.length - body.length)` and `stripFrontmatter` only
 * ever returns a suffix. No input needs a special case: CRLF, an unterminated
 * `---`, an empty block, a body full of horizontal rules, the empty string.
 * That is asserted as a property over a table in `__tests__/frontmatter.test.ts`
 * rather than as one lucky example.
 */

import { drawingName, isDrawingPath } from "@context/drawings";
import { MARKER_RE } from "@context/shared/src/comments.cjs";
import { isolateForDisplay } from "@context/shared/src/displayText.cjs";
import { standardEmojiNamed } from "./emoji/standardEmoji";
import { isSheetPath } from "../../../../mcp/src/sheets/csv.js";
import { withoutSortPrefix } from "./paths";

import { stripFrontmatter } from "../../share/markdown";

/** The frontmatter block and the body it precedes, as they sit in the file. */
export interface SplitNote {
  /** The raw frontmatter block INCLUDING its `---` fences, or `""` when there is none. */
  frontmatter: string;
  /** Everything after the closing fence. Byte-for-byte the rest of the file. */
  body: string;
}

/** One `key: value` line from the frontmatter, for the Properties list. */
export interface Property {
  key: string;
  value: string;
}

/**
 * Cut a note into its frontmatter block and its body.
 *
 * `splitNote(s).frontmatter + splitNote(s).body === s`, always. See the file
 * comment for why that is a property of how this is written rather than of how
 * carefully it was written.
 *
 * What counts as frontmatter is `stripFrontmatter`'s judgement and not this
 * module's, which includes one case worth knowing: a note that opens with a
 * horizontal rule and has another one further down has the text between them
 * treated as a block. That is the share viewer's long-standing behaviour, the
 * two surfaces now agree about it, and the cost here is a Properties row with
 * nothing parseable in it rather than a lost paragraph — the body is still
 * returned byte for byte, and the file is never rewritten.
 */
export function splitNote(source: string): SplitNote {
  const body = stripFrontmatter(source);
  return { frontmatter: source.slice(0, source.length - body.length), body };
}

/**
 * `splitNote`, for the phone's editor, whose buffer is the body alone: the
 * blank lines between the block and the first words go with the block, since
 * they are the space under metadata nobody is looking at and drew an empty
 * line over every such note's title. The two halves still add up to the file.
 * A body with no words yet keeps its lines, so there is somewhere to type.
 */
export function splitForEditing(source: string): SplitNote {
  const { frontmatter, body } = splitNote(source);
  if (frontmatter === "") return { frontmatter, body };
  const blank = /^(?:[ \t]*\r?\n)+(?=[^\r\n])/.exec(body)?.[0].length ?? 0;
  return { frontmatter: frontmatter + body.slice(0, blank), body: body.slice(blank) };
}

/**
 * The `key: value` lines inside a frontmatter block, in file order.
 *
 * Deliberately a shallow scalar reader, and never a writer. Fence lines, blank
 * lines and anything without a colon are skipped; the first colon splits, so a
 * value that contains one (an ISO timestamp, a URL) survives whole; surrounding
 * double or single quotes are dropped because they are YAML's syntax rather
 * than part of what the note says.
 *
 * Everything else is passed through as raw text. A nested map's children appear
 * as flat rows and a list's items disappear, which is honest for a row whose
 * job is to get metadata off the reader's first screen, and would be
 * indefensible if anything downstream serialized these back.
 */
export function properties(frontmatter: string): Property[] {
  const found: Property[] = [];
  for (const line of frontmatter.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("---")) continue;
    const colon = trimmed.indexOf(":");
    if (colon === -1) continue;
    const key = trimmed.slice(0, colon).trim();
    if (key === "") continue;
    found.push({ key, value: unquote(trimmed.slice(colon + 1).trim()) });
  }
  return found;
}

/** Drop the quotes YAML wrote, never anything the value itself contains. */
function unquote(value: string): string {
  const quote = value.charAt(0);
  const quoted = value.length >= 2 && (quote === '"' || quote === "'") && value.endsWith(quote);
  return quoted ? value.slice(1, -1) : value;
}

/**
 * The title the frontmatter claims, if it claims one.
 *
 * `title` first because it is the one a person writes on purpose; then
 * `subject`, which is what an ingested email carries and is the closest thing
 * that note has to a name; then `name`. `null` when none of them is present or
 * all of them are empty, which leaves the caller to say what a note with no
 * stated title should be called — this function refuses to guess.
 */
export function frontmatterTitle(frontmatter: string): string | null {
  const rows = properties(frontmatter);
  for (const key of ["title", "subject", "name"]) {
    const value = rows.find((row) => row.key === key)?.value.trim();
    if (value !== undefined && value !== "") return value;
  }
  return null;
}

/**
 * What to call this note at the top of the screen.
 *
 * Three rungs, in the order of how much somebody meant them. The frontmatter's
 * title was written to name the note. A body's opening `# Heading` is the
 * document naming itself. The filename is what is left, and for a captured note
 * it is often a content hash — `0-inbox/email/3efac11d….md` — which is exactly
 * why the first two rungs exist.
 *
 * It never returns an empty string. A heading row with nothing in it reads as a
 * broken screen rather than as an unnamed note, so the last resort is the raw
 * basename and then the path itself, which is always *something*.
 */
export function noteHeading(source: string, path: string): string {
  /*
    CONTAINED ONCE, AT THE ONE PLACE EVERY RUNG LEAVES BY.

    All four rungs return somebody else's string: a title the note gives
    itself, a heading in its body, a drawing's name, and the filename out of
    the customer's bucket. This is the inline title, the tab and the breadcrumb
    leaf, so an override in any of them reverses the app's own words around it.

    Wrapping the exit rather than each `return` is deliberate — a fifth rung
    added later is contained without anybody remembering to.
  */
  return isolateForDisplay(withStandardEmoji(headingText(source, path)));
}

/**
 * `:tada:` as 🎉, the way the note's own body draws it.
 *
 * Only names in the standard table change. A workspace's own emoji stays as its
 * shortcode here, because its picture has to be fetched: `EmojiTitle` draws it
 * where a title is on screen. An unknown name — `10:30:45`, a Rails symbol —
 * is left exactly as written.
 */
function withStandardEmoji(title: string): string {
  return title.replace(/:([a-z0-9_+-]+):/g, (whole, name: string) => standardEmojiNamed(name)?.char ?? whole);
}

/**
 * The words a title shows, without comment anchors.
 *
 * A comment on words inside the heading wraps them in `<!--c:id-->…<!--/c:id-->`
 * (`comments.cjs`). The editor hides those markers, but a title is read off the
 * raw line, so without this the breadcrumb, the tab and the note head all spell
 * them out. Nothing is written back: the anchors stay in the file, where the
 * comment needs them.
 */
function withoutAnchors(text: string): string {
  return text.replace(MARKER_RE, "");
}

/** The frontmatter's title without anchors, or `null` when that leaves nothing. */
function statedTitle(frontmatter: string): string | null {
  const stated = frontmatterTitle(frontmatter);
  if (stated === null) return null;
  const words = withoutAnchors(stated).trim();
  return words === "" ? null : words;
}

function headingText(source: string, path: string): string {
  /*
    A sheet is not a document and has no title of its own: its name is the
    file's, with the `.csv` taken off, which is what the breadcrumb and the tab
    show. Read before the body, because a sheet's text is CSV and a cell that
    starts with `# ` is data, never a heading.
  */
  if (isSheetPath(path)) {
    const name = withoutSortPrefix(path.slice(path.lastIndexOf("/") + 1)).replace(/\.csv$/i, "").trim();
    return name !== "" ? name : path.slice(path.lastIndexOf("/") + 1);
  }
  const { frontmatter, body } = splitNote(source);

  const stated = statedTitle(frontmatter);
  if (stated !== null) return stated;

  /*
    A drawing skips the middle rung, because its body is not a document.

    Every `.excalidraw.md` the Obsidian plugin has ever written opens with
    `# Excalidraw Data`, the container heading for the sections below it. It is
    the plugin's scaffolding rather than the file naming itself, so the second
    rung read it and called every drawing in the console "Excalidraw Data" —
    the breadcrumb, the tab and the inline title all naming the format.

    The reader cannot even see the heading it was named after: `NoteEditor`
    draws a drawing through `DrawingView`, so the Markdown half is never on
    screen. And falling through to the rung below would leave `.excalidraw` on
    the end, because that rung trims one extension and a drawing carries two.
    `drawingName` is the one place that knows the suffix.
  */
  if (!isDrawingPath(path)) {
    const heading = firstHeading(body);
    if (heading !== null) return heading;
  } else {
    const name = withoutSortPrefix(drawingName(path)).trim();
    if (name !== "") return name;
  }

  /*
    The filename, minus the two things that are filing rather than a name: the
    extension, and the sort number. `1-plan.md` is a note called `plan`, the
    same answer the tree row, the tab and the breadcrumb give it — and this rung
    is what the inline title draws, so a disagreement here is two different
    names for one note on one screen.

    `withoutSortPrefix` before the extension trim, because both are anchored at
    opposite ends and the order only matters for a name that is nothing but a
    prefix: `1-.md` keeps its number rather than being drawn as a dotfile.
  */
  const basename = path.slice(path.lastIndexOf("/") + 1);
  const withoutExtension = withoutSortPrefix(basename).replace(/\.md$/i, "").trim();
  if (withoutExtension !== "") return withoutExtension;
  return basename !== "" ? basename : path;
}

/**
 * Which rung `noteHeading` landed on.
 *
 * The inline title is drawn from it, and when the answer is `"heading"` it must
 * *not* be drawn — the note's own `# H1` is already on screen a few lines down,
 * and rendering both shows the same string twice on the first screen.
 *
 * The obvious fix — strip the heading out of the displayed body — is wrong here
 * and dangerous: on a phone the body is not a preview, it is the editor's
 * buffer (`NoteEditor` passes it straight to `LiveEditor`, which reattaches the
 * frontmatter on change). Removing a line from it would delete that heading from
 * the customer's file on the next save. So nothing is removed from anything;
 * the title simply steps aside for the heading that is already there.
 *
 * This is also why Obsidian never looks doubled: its inline title is the
 * *filename*, so `index` sits happily above a body headed `Context — manifest`.
 * Ours collides only because a heading is one of the rungs.
 */
export type HeadingSource = "frontmatter" | "heading" | "filename";

/**
 * `path` is optional because a caller can be asking before the editor holds
 * one, and it changes exactly one answer: a drawing is never named by its
 * body's heading (see `noteHeading`), so reporting `"heading"` for one would
 * hide the title on the single screen where nothing else names the file —
 * `DrawingView` draws a picture, not the `# Excalidraw Data` it was named
 * after.
 */
export function noteHeadingSource(source: string, path?: string | null): HeadingSource {
  const { frontmatter, body } = splitNote(source);
  const stated = statedTitle(frontmatter);
  const drawn = typeof path === "string" && isDrawingPath(path);
  if (stated !== null) {
    /*
      One header on a page (Seyi, 2027-01-02: "its annoying some pages have 2
      headers"). A body that opens with its own `# H1` already has its header,
      whether or not it says what the stated title says: "Launch plan" over
      "Launch plan (SUPA-93)" is one name drawn twice. The stated title stays in
      the properties and still names it in search. Under other words, only a heading
      that repeats the title makes it step aside; any other is a section.
    */
    const heading = drawn ? null : scanFirstHeading(body);
    if (heading !== null && (heading.opens || sameWords(heading.text, stated))) return "heading";
    return "frontmatter";
  }
  if (drawn) return "filename";
  if (firstHeading(body) !== null) return "heading";
  // A new note's empty title (`# `, `seedFor`): the editor draws the grey
  // "Title" in it (`untitledTitle.ts`), so the file's made-up name is not
  // drawn above it as well.
  if (/^#\s*$/.test(body.split(/\r?\n/).find((line) => line.trim() !== "")?.trim() ?? "")) return "heading";
  return "filename";
}

function sameWords(a: string, b: string): boolean {
  const words = (text: string) => withoutAnchors(text).trim().replace(/\s+/g, " ");
  return words(a) === words(b);
}

/**
 * The text of the body's first level-1 ATX heading, or `null`.
 *
 * Fenced code is skipped, because a note holding a shell script would otherwise
 * be titled after its shebang comment — and because `share/markdown.ts` reads
 * the same lines as code rather than as headings, so the two surfaces would
 * disagree about the same file. A trailing run of `#`s is ATX's optional
 * closing sequence and is dropped — but only when whitespace precedes it, or
 * `# C#` would be titled `C`. An empty heading names nothing, so the scan
 * carries on past it.
 */
function firstHeading(body: string): string | null {
  return scanFirstHeading(body)?.text ?? null;
}

/**
 * One scan, two callers — so the title and where it sits can never disagree
 * about which heading won. `opens` is whether nothing is written above it.
 */
function scanFirstHeading(body: string): { text: string; opens: boolean } | null {
  let inFence = false;
  const lines = body.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (/^\s*(?:`{3,}|~{3,})/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^\s*#(?:\s+(.*))?$/.exec(line);
    if (match === null) continue;
    const text = withoutAnchors(match[1] ?? "").replace(/\s+#+\s*$/, "").trim();
    if (text !== "") return { text, opens: lines.slice(0, index).every((above) => above.trim() === "") };
  }
  return null;
}
