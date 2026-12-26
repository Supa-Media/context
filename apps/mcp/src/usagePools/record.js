/**
 * What `usage_pools` itself put in force: the applied assignments and the kill switch (SUPA-240). The sheet is a note a
 * person can edit by hand, which would skip the tool's permission and apply checks, so the runner never takes an
 * assignment from the sheet alone. It takes one only when this record has it too. The record's path is reserved
 * (`.context/`), so no note tool writes it. A hand edit can therefore stop a plan, never start or change one.
 */
export const APPLIED_KEY = ".context/usage-pools/applied.json";

const FIELDS = ["bot", "pool", "harness", "account", "model", "by", "at"];
const SAME = ["pool", "harness", "account", "model"];

/** `{record, etag}`; `record` is null when there is none or it does not read back, `etag` null when nothing is there. */
export async function readApplied(store) {
  const found = await store.get(APPLIED_KEY);
  if (!found) return { record: null, etag: null };
  try {
    const parsed = JSON.parse(await found.text());
    const record = typeof parsed?.kill === "boolean" && Array.isArray(parsed.assignments) && parsed.assignments.every((each) => each && typeof each === "object")
      ? parsed
      : null;
    return { record, etag: found.etag };
  } catch {
    return { record: null, etag: found.etag };
  }
}

/** Saves over exactly what was read. False when someone else saved first. */
export async function writeApplied(store, { kill, assignments }, etag) {
  const body = JSON.stringify({ kill, assignments: assignments.map((each) => Object.fromEntries(FIELDS.map((field) => [field, each[field]]))) });
  return Boolean(await store.put(APPLIED_KEY, body, { onlyIf: etag === null ? { absent: true } : { etagMatches: etag } }));
}

/** The sheet's state as the tool works on it: assignments are the record's, and either one can hold the kill switch. */
export function withApplied(state, record) {
  return { ...state, kill: state.kill || record?.kill === true, assignments: record?.assignments ?? [] };
}

/** The state the runner may act on: only assignments the sheet and the record both hold, unchanged. */
export function inForce(state, record) {
  const applied = withApplied(state, record);
  return {
    ...applied,
    assignments: applied.assignments.filter((each) => state.assignments.some((row) => row.bot === each.bot && SAME.every((field) => row[field] === each[field]))),
  };
}
