/**
 * One live note's front matter from the facts kept here, read again first if its text changed (`facts.js`). Null when
 * it can't be read or is sealed. With `dryRun`, a changed note is read without keeping what it says.
 */
export function notePropertiesOf({ sql, stale, parsed, read, preview }) {
  return (note, dryRun = false) => {
    if (stale(note)) {
      if (dryRun) return preview(note)?.properties ?? null;
      read(note);
    }
    if (!parsed(note)) return null;
    const row = sql.exec("SELECT props FROM ws_facts WHERE key = ?", note.key).toArray()[0];
    if (typeof row?.props !== "string") return null;
    try {
      return JSON.parse(row.props)?.properties ?? null;
    } catch {
      return null;
    }
  };
}
