/**
 * How people write names and lines, read the same way by every surface: a name with its brackets off, the names in an
 * `owner:` line, a line cut short, a sheet's cell by its column's name. Pure, and no app's own.
 */

/** The longest line kept of what somebody wrote, where nobody asks for another length. */
const SHORT_WORDS = 240;

/** Words somebody wrote as one short line: spaces folded, cut at `max` on a word with an ellipsis. */
function shortWords(words, max = SHORT_WORDS) {
  const flat = String(words ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max / 2 ? cut.slice(0, space) : cut).replace(/[\s.,;:]+$/, "")}…`;
}

/** Every name an `owner:`, `builder:` or `assignee:` value holds: `"Steve Jobs (co-owner Bug Basher)"` → both. */
function namesIn(value) {
  const text = Array.isArray(value) ? value.filter((each) => typeof each === "string").join(", ") : typeof value === "string" ? value : "";
  return text
    .replace(/[()[\]]/g, ",")
    .split(/,|;|\/|\band\b|\bwith\b|\bco-owner\b|\bco-builder\b/i)
    .map((each) => each.replace(/^\s*@?/, "").trim())
    .filter((each) => each !== "");
}

/** A name as written, without a trailing "(…)", a leading "@" or doubled spaces. */
const plainName = (words) => String(words ?? "").trim().replace(/\s*\([^)]*\)\s*$/, "").replace(/^@+/, "").replace(/\s+/g, " ").trim();
const sameName = (a, b) => plainName(a) !== "" && plainName(a).toLowerCase() === plainName(b).toLowerCase();

/** The column `name` names in `names`, or undefined. */
const columnNamed = (names, name) => names.find((each) => each.trim().toLowerCase() === name);

/** The trimmed text of `row`'s `name` cell, or an empty string where there is none. */
const cellText = (row, name) => String(row?.[columnNamed(Object.keys(row ?? {}), name)] ?? "").trim();

/** An `area:` line as compared: no `@`, no slashes at either end, any case (the app's `areaKey`). */
const areaKey = (value) => String(value ?? "").trim().replace(/^@+/, "").replace(/^\/+|\/+$/g, "").toLowerCase();

module.exports = { areaKey, SHORT_WORDS, shortWords, namesIn, plainName, sameName, columnNamed, cellText };
