/**
 * What `usage_pools` itself put in force: the pools, the ratings, the applied assignments and the kill switch
 * (SUPA-240). The sheet is a note a person can edit by hand, which would skip the tool's permission and apply checks, so
 * nothing is authorized by the sheet alone: the tool plans only from this record's pools and ratings, and the runner
 * takes an assignment only when the sheet and this record both hold it. The record's path is reserved (`.context/`), so
 * no note tool writes it. A hand edit can therefore stop a plan, never start or change one.
 */
export const APPLIED_KEY = ".context/usage-pools/applied.json";

const FIELDS = ["bot", "pool", "harness", "account", "model", "by", "at"];
const SAME = ["pool", "harness", "account", "model"];

const list = (value) => (Array.isArray(value) && value.every((each) => each && typeof each === "object") ? value : null);

/** `{record, etag}`; `record` is null when there is none or it does not read back, `etag` null when nothing is there. */
export async function readApplied(store) {
  const found = await store.get(APPLIED_KEY);
  if (!found) return { record: null, etag: null };
  try {
    const parsed = JSON.parse(await found.text());
    const record = typeof parsed?.kill === "boolean" && list(parsed.assignments)
      ? { ...parsed, pools: list(parsed.pools) ?? [], ratings: list(parsed.ratings) ?? [] }
      : null;
    return { record, etag: found.etag };
  } catch {
    return { record: null, etag: found.etag };
  }
}

/**
 * Saves over exactly what was read, and returns the new `{etag}`; null when someone else saved first. `rev` makes every
 * save differ, so two saves of the same content still cannot both pass.
 */
export async function writeApplied(store, { kill, pools, ratings, assignments }, etag) {
  const rev = crypto.randomUUID();
  const body = JSON.stringify({
    rev, kill, pools, ratings,
    assignments: assignments.map((each) => Object.fromEntries(FIELDS.map((field) => [field, each[field]]))),
  });
  if (!(await store.put(APPLIED_KEY, body, { onlyIf: etag === null ? { absent: true } : { etagMatches: etag } }))) return null;
  const saved = await store.get(APPLIED_KEY);
  return saved && JSON.parse(await saved.text()).rev === rev ? { etag: saved.etag } : null;
}

export const sameAssignment = (a, b) => a.bot === b.bot && SAME.every((field) => a[field] === b[field]);

/** The state the runner may act on: only assignments the sheet and the record both hold, and either one's kill. */
export function inForce(state, record) {
  return {
    ...state,
    kill: state.kill || record?.kill === true,
    assignments: (record?.assignments ?? []).filter((each) => state.assignments.some((row) => sameAssignment(row, each))),
  };
}
