/**
 * The mail notes a `mail_archive` run left as they are, remembered so later runs pass them over unread
 * (`tools/mailArchive.js`). On 2026-12-05, 21 of @supa's mail notes were left untouched because their threads would
 * read differently after the rewrite, and every later call read each of them again, with its archive copy, to say so.
 *
 * They are kept in one private note under the month's archive root, `<root>left-as-is.md`, a plain list the owner can
 * read: each line names the note, its size and how many closed threads it held when it was left, and why. A note is
 * passed over only while the listing still says the same size and closed count; one that took new mail, or whose
 * threads have closed since, is tried again. Deleting a line tries that note again too, and a new month's root starts
 * an empty list. Nothing here reads or writes: this is the note's format.
 */

/** The list's name under an archive root. Every archived copy is `<root><…>/mail/<name>.md`, never at the root itself. */
export const SKIPS_NAME = "left-as-is.md";
export const skipsPathOf = (root) => `${root}${SKIPS_NAME}`;

/** What the listing says of a note, as the list keeps it: its size and closed threads. */
export const fingerprintOf = ({ bytes, closed }) => `${Number.isFinite(bytes) ? bytes : 0}:${Number.isFinite(closed) ? closed : 0}`;

const LINE = /^- `([^`\n]+)` · (\d+) bytes · (\d+) closed · (.*)$/;

/** The list's notes: path → `{ bytes, closed, why }`. Lines it does not recognise are dropped. */
export function parseSkips(text) {
  const skips = new Map();
  for (const line of String(text ?? "").split("\n")) {
    const found = LINE.exec(line.trim());
    if (found) skips.set(found[1], { bytes: Number(found[2]), closed: Number(found[3]), why: found[4] });
  }
  return skips;
}

/** The list as a note: private, one line per note, sorted by path. `skips` is path → `{ bytes, closed, why }`. */
export function formatSkips(skips, root) {
  const lines = [...skips.keys()].filter((path) => !/[`\n]/.test(path)).sort().map((path) => {
    const { bytes, closed, why } = skips.get(path);
    return `- \`${path}\` · ${bytes} bytes · ${closed} closed · ${String(why).replace(/\s+/g, " ").slice(0, 200)}`;
  });
  return [
    "---",
    "kind: mail-archive-left-as-is",
    "---",
    `# Mail left as it is (${root})`,
    "",
    "`manage mail_archive` left these mail notes untouched, because rewriting them would change how their threads read. A run passes each over",
    "unread while its size and closed threads stay as below; one that changes is tried again. Delete a line to try that note again.",
    "",
    ...lines,
    "",
  ].join("\n");
}

/** Whether a skip reason is one the same note would give again on the next run (as opposed to a passing failure). */
export const lastingSkip = (row) =>
  typeof row?.skipped === "string" && (row.skipped.startsWith("left as it is: ") || row.skipped === "an archive copy is already there with other mail");
