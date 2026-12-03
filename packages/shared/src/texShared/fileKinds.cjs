/**
 * What kind of file a path names, decided in one place.
 *
 * Context keeps two kinds of file as text it reads and writes itself: a note
 * (`.md`, Markdown) and a sheet (`.csv`, a table with typed headers,
 * `docs/decisions/sheets.md`). Everything else (a picture, a PDF, a sound) is
 * a file: bytes Context stores and shows but never opens as text. A path's
 * kind is its last extension in any case, so `Budget.CSV` is a sheet.
 *
 * One question is asked exactly: whether a path may carry its own visibility
 * (`takesExactOverride`). The privacy engine's exact-note parser
 * (`apps/mcp/src/privacy/engine.js`) matches `.md` and `.csv` as written, and
 * one line it refuses makes the whole manifest unreadable, so a gate that
 * writes an override must not hand it a `.CSV`.
 *
 * Before this list, about 150 places asked `path.endsWith(".md")` on their
 * own, and every new text type had to be added to each of them by hand; the
 * ones that were (`|| .csv`) already disagreed with each other. Ask here
 * instead, and add a new text type with one line in `TEXT_KINDS`
 * (`docs/decisions/file-kinds.md`). `scripts/check-file-kinds.mjs` fails a
 * pull request that adds a hard-coded extension test anywhere else.
 *
 * A check that means Markdown on purpose (a form, a `.page.md`, front matter,
 * a routine, live co-editing) asks `isNotePath`. A check that means "text
 * Context reads and writes" (listing, search, visibility, saving) asks
 * `isTextFilePath`.
 *
 * Dependency-free CommonJS, so the gateway, Convex, the app and Tex all read
 * the same copy.
 */

const NOTE = "note";
const SHEET = "sheet";
const FILE = "file";
/** A live mock: a page of HTML a note embeds with `![[name.html]]` (`docs/decisions/app-and-console/live-mocks.md`). */
const MOCK = "mock";

/** The text kinds, by lowercased extension. One line adds one. */
const TEXT_KINDS = Object.freeze({
  ".md": NOTE,
  ".csv": SHEET,
  ".html": MOCK,
});

/** The extensions Context reads and writes as text, in `TEXT_KINDS` order. */
const TEXT_EXTENSIONS = Object.freeze(Object.keys(TEXT_KINDS));

/**
 * A path's last extension, lowercased, with its dot: `a/b.CSV` → `.csv`.
 * A name with no dot after its first character has none (`""`), so a
 * dot-file such as `.gitignore` is not an extension.
 *
 * @param {unknown} path
 * @returns {string}
 */
function extensionOf(path) {
  return writtenExtensionOf(path).toLowerCase();
}

/** The last extension as written, with its dot: `a/b.CSV` → `.CSV`. @param {unknown} path */
function writtenExtensionOf(path) {
  if (typeof path !== "string") return "";
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot) : "";
}

/**
 * `note`, `sheet` or `file`. A folder path, or anything that is not a string,
 * is `file`: callers decide folders by the row, never by the name.
 *
 * @param {unknown} path
 * @returns {"note" | "sheet" | "file"}
 */
function kindOf(path) {
  const extension = extensionOf(path);
  return Object.prototype.hasOwnProperty.call(TEXT_KINDS, extension) ? TEXT_KINDS[extension] : FILE;
}

/** A Markdown note (`.md`). @param {unknown} path */
function isNotePath(path) {
  return kindOf(path) === NOTE;
}

/** A live mock (`.html`). @param {unknown} path */
function isMockPath(path) {
  return kindOf(path) === MOCK;
}

/** A sheet (`.csv`). @param {unknown} path */
function isSheetPath(path) {
  return kindOf(path) === SHEET;
}

/** Text Context reads and writes itself: a note, a sheet or a mock. @param {unknown} path */
function isTextFilePath(path) {
  return kindOf(path) !== FILE;
}

/**
 * A name without its text extension: `readings.csv` → `readings`,
 * `Plan.MD` → `Plan`. Any other name is returned as it is, so `photo.png`
 * keeps its `.png`. @param {string} name
 */
function withoutTextExtension(name) {
  return isTextFilePath(name) ? name.slice(0, -extensionOf(name).length) : name;
}

/** The extensions the privacy parsers match, as written. A mock is not one: it takes its folder's visibility. */
const EXACT_OVERRIDE_EXTENSIONS = Object.freeze([".md", ".csv"]);

/**
 * Text whose extension is written exactly as the privacy parsers match it, the
 * only paths they take an exact override for. `Budget.CSV` is a sheet, but it
 * takes its folder's visibility, and so does every `.html` mock: one line the
 * parsers refuse makes the whole manifest unreadable. @param {unknown} path
 */
function takesExactOverride(path) {
  return EXACT_OVERRIDE_EXTENSIONS.includes(writtenExtensionOf(path));
}

module.exports = {
  NOTE,
  SHEET,
  MOCK,
  FILE,
  TEXT_KINDS,
  TEXT_EXTENSIONS,
  extensionOf,
  kindOf,
  isNotePath,
  isSheetPath,
  isMockPath,
  isTextFilePath,
  takesExactOverride,
  withoutTextExtension,
};
