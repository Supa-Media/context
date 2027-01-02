/**
 * A person's own small choices, kept in their own object (SUPA-93, `docs/decisions/storage-and-credentials/person-choices.md`):
 * Light or Dark, the Feedback switches, the editor's spelling settings and added words, and the last devlog week read.
 * The app reads and writes them over its access socket (`choiceTopics.js`).
 *
 * They lived in the control plane, one table each. This object has never heard of a choice until the app brings it over
 * once (`carry`): a choice not carried is left out of `all()`, so the app knows to ask the old place, and one carried as
 * `null` says the person never chose. A carry never lands over a choice already here.
 */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS person_choices (name TEXT PRIMARY KEY, value TEXT, at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS person_words (lowered TEXT PRIMARY KEY, word TEXT NOT NULL, seq INTEGER NOT NULL)`,
];

/** More words than anybody adds by hand; a ceiling on a client stuck adding. */
export const MAX_WORDS = 5000;
/** The longest word kept. The longest English dictionary word is 45 letters. */
const MAX_WORD_LENGTH = 64;
/** Letters, with apostrophes and hyphens inside, so the list cannot be used to store a sentence. */
const WORD = /^[\p{L}\p{M}](?:[\p{L}\p{M}'’-]*[\p{L}\p{M}])?$/u;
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
const plain = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const bool = (value) => (typeof value === "boolean" ? value : refuse("bad_choice"));
const oneOf = (value, options) => (options.includes(value) ? value : refuse("bad_choice"));

/** Each choice's own fields, whole: what is not named here is never kept. */
const CHECKS = {
  appearance: ({ appearance }) => ({ appearance: oneOf(appearance, ["system", "light", "dark"]) }),
  telemetry: ({ crashReports, screenCounts, recordings }) => ({ crashReports: bool(crashReports), screenCounts: bool(screenCounts), recordings: bool(recordings) }),
  spelling: ({ enabled, language, showMarkdown }) => ({ enabled: bool(enabled), language: oneOf(language, ["en-US", "en-GB"]), showMarkdown: bool(showMarkdown) }),
  devlog: ({ week }) => ({ week: Number.isSafeInteger(week) && week >= 1 && week <= MAX_WEEK ? week : refuse("bad_choice") }),
};
export const CHOICES = Object.freeze(Object.keys(CHECKS));

const checked = (name, value) => {
  if (!Object.hasOwn(CHECKS, name) || !plain(value)) refuse("bad_choice");
  return CHECKS[name](value);
};
const wordOf = (word) => {
  const clean = typeof word === "string" ? word.trim().normalize("NFC") : "";
  return clean.length <= MAX_WORD_LENGTH && WORD.test(clean) ? clean : refuse("bad_word");
};

const all = (cursor) => (typeof cursor?.toArray === "function" ? cursor.toArray() : []);

export function personChoices(sql) {
  for (const statement of SCHEMA) sql.exec(statement);
  const held = (name) => all(sql.exec(`SELECT value, at FROM person_choices WHERE name = ?`, name))[0] ?? null;
  const keep = (name, value, at) => {
    sql.exec(`INSERT INTO person_choices (name, value, at) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value, at = excluded.at`, name, value === null ? null : JSON.stringify(value), at);
    return at;
  };
  // full-scan-ok: one person's own added words, MAX_WORDS at most
  const words = () => all(sql.exec(`SELECT word FROM person_words ORDER BY seq`)).map((row) => row.word);
  const addWord = (word) => {
    const clean = wordOf(word);
    const lowered = clean.toLowerCase();
    if (all(sql.exec(`SELECT 1 FROM person_words WHERE lowered = ?`, lowered)).length > 0) return;
    // full-scan-ok: one person's own added words, MAX_WORDS at most
    const { n, last } = all(sql.exec(`SELECT COUNT(*) AS n, MAX(seq) AS last FROM person_words`))[0];
    if (Number(n) >= MAX_WORDS) refuse("dictionary_full");
    sql.exec(`INSERT INTO person_words (lowered, word, seq) VALUES (?, ?, ?)`, lowered, clean, Number(last ?? 0) + 1);
  };
  /** The spelling settings as they stand, for a change to a part of them or to the words; refused until they are carried. */
  const spelling = () => {
    const row = held("spelling");
    if (row === null) refuse("not_carried");
    return row.value === null ? { enabled: true, language: "en-US", showMarkdown: false } : JSON.parse(row.value);
  };
  /** Never earlier than what it replaces, so a device comparing the two takes the newer. */
  const clock = (name, now) => Math.max(now, Number(held(name)?.at ?? 0) + 1);

  return {
    /** `{name: {...value, updatedAt} | null}` for every choice held, the words beside the spelling settings. */
    all() {
      const out = {};
      for (const name of CHOICES) {
        const row = held(name);
        if (row === null) continue;
        out[name] = row.value === null ? null : { ...JSON.parse(row.value), ...(name === "spelling" ? { words: words() } : {}), updatedAt: Number(row.at) };
      }
      return out;
    },
    /**
     * A choice as the control plane held it, kept only while this object holds none. `updatedAt` is when it was made, by
     * that clock. A long word list comes in parts, the last without `more`: until then the spelling is not carried.
     */
    carry(name, value, now = Date.now()) {
      if (!Object.hasOwn(CHECKS, name)) refuse("bad_choice");
      if (held(name) !== null) return { carried: false };
      if (value === null) return keep(name, null, now), { carried: true };
      const kept = checked(name, value);
      if (!Number.isSafeInteger(value.updatedAt) || value.updatedAt < 0) refuse("bad_choice");
      if (name === "spelling") {
        if (!Array.isArray(value.words) || value.words.length > MAX_WORDS) refuse("bad_choice");
        for (const word of value.words) {
          try {
            addWord(word);
          } catch {
            // One word this would not take today is no reason to lose the rest, or to ask for them for ever.
          }
        }
        if (value.more === true) return { carried: false };
      }
      keep(name, kept, Math.min(value.updatedAt, now));
      return { carried: true };
    },
    /** One whole choice replaced (never the words); answers when it was taken. The week read only moves on. */
    set(name, value, now = Date.now()) {
      if (name === "spelling") {
        // Any of its fields; the rest stay.
        if (!plain(value)) refuse("bad_choice");
        return keep(name, checked(name, { ...spelling(), ...value }), clock(name, now));
      }
      const next = checked(name, value);
      const row = held(name);
      if (name === "devlog" && typeof row?.value === "string" && JSON.parse(row.value).week >= next.week) return Number(row.at);
      return keep(name, next, clock(name, now));
    },
    /** The account goes: all of it, and the words. */
    clear() {
      // full-scan-ok: one person's own choices and words, all of them
      sql.exec(`DELETE FROM person_choices`);
      // full-scan-ok: one person's own choices and words, all of them
      sql.exec(`DELETE FROM person_words`);
    },
    learn(word, now = Date.now()) {
      const settings = spelling();
      addWord(word);
      return keep("spelling", settings, clock("spelling", now));
    },
    forget(word, now = Date.now()) {
      const settings = spelling();
      if (typeof word !== "string") refuse("bad_word");
      sql.exec(`DELETE FROM person_words WHERE lowered = ?`, word.trim().normalize("NFC").toLowerCase());
      return keep("spelling", settings, clock("spelling", now));
    },
  };
}

/** The access socket's topic and writes for them (`personTopics.js`): only ever the object's own person's. */
export function choiceTopics(choices, { served, allowed, changed, now }) {
  const write = (work) => async (reader, args) => {
    allowed(reader);
    const answer = work(args, now());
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
    ops: {
      carry_choice: write(({ name, value }, at) => choices.carry(name, value, at)),
      set_choice: write(({ name, value }, at) => choices.set(name, value, at)),
      learn_word: write(({ word }, at) => choices.learn(word, at)),
      forget_word: write(({ word }, at) => choices.forget(word, at)),
    },
  };
}
