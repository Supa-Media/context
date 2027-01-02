/**
 * A person's own small choices, kept in their own object (SUPA-93, `docs/decisions/storage-and-credentials/person-choices.md`):
 * Light or Dark, and the last devlog week read. The app reads and writes them over its access socket (`personTopics.js`).
 *
 * They lived in the control plane, one table each. This object has never heard of a choice until the app brings it over
 * once (`carry`): a choice not carried is left out of `all()`, so the app knows to ask the old place, and one carried as
 * `null` says the person never chose. A carry never lands over a choice already here.
 */

const SCHEMA = `CREATE TABLE IF NOT EXISTS person_choices (name TEXT PRIMARY KEY, value TEXT, at INTEGER NOT NULL)`;
/** The row that says the account went, so an app still open can't bring anything back. */
const GONE = "gone";
const MAX_WEEK = 10_000;

/** Thrown for a choice this object will not keep; `code` is what the app is told. */
export class ChoiceRefused extends Error {
  constructor(code) {
    super(code);
    this.name = "ChoiceRefused";
    this.code = code;
  }
}

const refuse = (code) => {
  throw new ChoiceRefused(code);
};

/** Each choice's own fields, whole: what is not named here is never kept. */
const CHECKS = {
  appearance: ({ appearance }) => (["system", "light", "dark"].includes(appearance) ? { appearance } : refuse("bad_choice")),
  devlog: ({ week }) => (Number.isSafeInteger(week) && week >= 1 && week <= MAX_WEEK ? { week } : refuse("bad_choice")),
};

const checked = (name, value) => {
  if (!Object.hasOwn(CHECKS, name) || value === null || typeof value !== "object" || Array.isArray(value)) refuse("bad_choice");
  return CHECKS[name](value);
};

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function personChoices(sql) {
  sql.exec(SCHEMA);
  const held = (name) => all(sql.exec(`SELECT value, at FROM person_choices WHERE name = ?`, name))[0] ?? null;
  const keep = (name, value, at) => {
    sql.exec(`INSERT INTO person_choices (name, value, at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, at = excluded.at`, name, value === null ? null : JSON.stringify(value), at);
    return at;
  };
  const here = () => {
    if (held(GONE) !== null) refuse("gone");
  };

  return {
    /** `{name: {...value, updatedAt} | null}` for every choice held. */
    all() {
      const out = {};
      for (const name of Object.keys(CHECKS)) {
        const row = held(name);
        if (row !== null) out[name] = row.value === null ? null : { ...JSON.parse(row.value), updatedAt: Number(row.at) };
      }
      return out;
    },
    /** A choice as the control plane held it, kept only while this object holds none. `updatedAt` is when it was made, by that clock. */
    carry(name, value, now = Date.now()) {
      here();
      const kept = value === null && Object.hasOwn(CHECKS, name) ? null : checked(name, value);
      if (kept !== null && (!Number.isSafeInteger(value.updatedAt) || value.updatedAt < 0)) refuse("bad_choice");
      if (held(name) !== null) return { carried: false };
      keep(name, kept, kept === null ? now : Math.min(value.updatedAt, now));
      return { carried: true };
    },
    /** One choice replaced; answers when it was taken, never earlier than what it replaces. The week read only moves on. */
    set(name, value, now = Date.now()) {
      here();
      const next = checked(name, value);
      const row = held(name);
      if (name === "devlog" && typeof row?.value === "string" && JSON.parse(row.value).week >= next.week) return Number(row.at);
      return keep(name, next, Math.max(now, Number(row?.at ?? 0) + 1));
    },
    /** The account goes: all of it, for good. */
    clear(now = Date.now()) {
      for (const name of Object.keys(CHECKS)) sql.exec(`DELETE FROM person_choices WHERE name = ?`, name);
      keep(GONE, null, now);
    },
  };
}

/** The access socket's topic and writes for them (`personTopics.js`): only ever the object's own person's. */
export function choiceTopics(choices, { served, allowed, changed, now }) {
  const write = (work) => async (reader, { name, value }) => {
    allowed(reader);
    const answer = work(name, value, now());
    changed();
    return answer;
  };
  return {
    topic: {
      served,
      rows: (reader) => {
        allowed(reader);
        return { workspaceId: reader.workspaceId, choices: choices.all() };
      },
    },
    ops: { carry_choice: write((...args) => choices.carry(...args)), set_choice: write((...args) => choices.set(...args)) },
  };
}
