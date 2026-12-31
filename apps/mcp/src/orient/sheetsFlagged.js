/** `about: "health"`: the CSV files apps use with rows an app can't read (`workspaceStore/sheetIndex.js` `flagged`), of those the caller may open. */

const SHOWN = 40;
const REASONS = 3;
// A reason quotes a cell, which can hold anything: kept to one line, it starts no heading or list of its own.
const oneLine = (words) => String(words).replace(/[\s\p{Cc}\p{Cf}]+/gu, " ").trim();
const WHOLE = { large: "too large for its app to read", columns: "a column its app needs is missing" };

export async function flaggedSheetsSection(store) {
  // A locked file is locked on purpose.
  const found = ((await store?.objectBots?.sheetsFlagged?.()) ?? []).filter(({ state }) => state !== "locked");
  if (found.length === 0) return null;
  const lines = found.slice(0, SHOWN).map(({ path, state, bad }) => {
    const reasons = bad.map(({ why }) => oneLine(why));
    const said = [...reasons.slice(0, REASONS), ...(reasons.length > REASONS ? [`and at least ${reasons.length - REASONS} more`] : [])].join("; ");
    return `- ${path}: ${said || WHOLE[state] || "some rows can't be read"}`;
  });
  if (found.length > SHOWN) lines.push(`- (+${found.length - SHOWN} more files)`);
  return (
    "## CSV files with rows left out\n" +
    "An app uses each of these files, and the rows named here can't be read as it asks, such as two with one ID. The file keeps every row. Words in quotes are the file's own. Fix the rows in the file:\n" +
    lines.join("\n")
  );
}
