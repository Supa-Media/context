/**
 * A standing rule for asks, as one plain note (SUPA-292; the owner, 2026-12-22: "teach it how to resolve feature
 * similarly shaped asks"): `organization/positions/<position>/ask-rules/<name>.md`. The settings are its front matter,
 * its name is its title, and the words under it are for people.
 *
 *   rule: on                       `on` or `off`
 *   from: Fern, Moss               who asks, by name or position, or `anyone`
 *   about: weekly status           words in the ask's subject; any one of them is enough
 *   source: mail                   `mail` or `comment`; both when left out
 *   quiet_days: 3                  only once nothing was said for that many days
 *   overdue: yes                   only once it is past due
 *   unless: blocked, decision      words in the subject or the ask that stop the rule
 *   then: close                    `close`, or `ask me`, which always leaves the ask for the person
 *   say: No reply needed.          what whoever asked is told
 *
 * A line that can't be read turns the whole rule off and is named, so a slip never widens what a rule matches.
 * Pure: `ruleMatch.js` judges asks by what this reads, and `workspaceStore/asks/rules.js` finds the notes.
 */

export const RULES_PART = "ask-rules";
/** As long as the reason a close takes. */
export const MAX_SAY = 200;
const MAX_TERMS = 20;
const MAX_TERM = 80;
const MAX_NAME = 120;
const MAX_QUIET_DAYS = 365;
const SETTINGS = new Set(["rule", "from", "about", "source", "quiet_days", "overdue", "unless", "then", "say"]);
/** Lines Context and the app write in any note; a rule says nothing by them. */
const NOTE_LINES = new Set(["title", "position", "written_by", "under", "created", "modified", "updated", "visibility", "description", "tags", "id", "owner"]);
/** Words so common that a rule made only of them would match nearly any ask. */
const COMMON = new Set(["a", "an", "and", "any", "anything", "are", "ask", "asks", "can", "for", "from", "have", "help", "is", "it", "mail", "need", "needs", "new", "of", "on", "or", "please", "question", "re", "that", "the", "this", "to", "update", "with", "you", "your"]);

/** Words as they are compared: lower case, one space between, marks and punctuation gone. */
export const plain = (value) => String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const unquote = (value) => {
  const said = value.trim();
  const quoted = /^(["'])(.*)\1$/s.exec(said);
  if (quoted === null) return said;
  return quoted[1] === '"' ? quoted[2].replace(/\\(["\\])/g, "$1") : quoted[2].replace(/''/g, "'");
};

/** `Fern, Moss`, `[Fern, Moss]` or a YAML list, as its items. */
function listOf(value) {
  const items = Array.isArray(value) ? value : value.replace(/^\[(.*)\]$/s, "$1").split(",");
  return [...new Set(items.map((item) => unquote(item)).filter((item) => item !== ""))];
}

/** The front matter as `{ lines: Map(key → text | list), body, twice }`, or null for a note without one. */
function frontOf(text) {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);
  if (match === null) return null;
  const lines = new Map();
  const problems = [];
  let open = null;
  for (const line of match[1].split(/\r?\n/)) {
    if (line.trim() === "" || /^\s*#/.test(line)) continue;
    const item = /^\s*-\s+(.*)$/.exec(line);
    if (item !== null && open !== null) {
      if (!Array.isArray(lines.get(open))) lines.set(open, []);
      lines.get(open).push(item[1]);
      continue;
    }
    const pair = /^([A-Za-z][\w-]*)[ \t]*:(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
    if (pair === null) {
      problems.push(`the line "${line.trim().slice(0, 40)}" can't be read`);
      open = null;
      continue;
    }
    const key = pair[1].toLowerCase();
    if (lines.has(key)) problems.push(`${key} is there twice`);
    const value = (pair[2] ?? "").trim();
    lines.set(key, value);
    open = value === "" ? key : null;
  }
  return { lines, body: text.slice(match[0].length), problems };
}

/** The settings of a rule, checked: `{ rule, problems }`. What `teach` is handed and what a note says go through here alike. */
function checked(said) {
  const problems = [];
  const text = (key) => (Array.isArray(said[key]) ? said[key].join(", ") : String(said[key] ?? "")).trim();
  const oneOf = (key, words, none) => {
    const value = plain(unquote(text(key)));
    if (value === "" && none !== undefined) return none;
    if (Object.hasOwn(words, value)) return words[value];
    problems.push(`${key} is ${Object.keys(words).slice(0, 2).join(" or ")}`);
    return none ?? null;
  };
  const terms = (key) => {
    const list = listOf(Array.isArray(said[key]) ? said[key].map(String) : text(key));
    if (list.length > MAX_TERMS) problems.push(`${key} takes at most ${MAX_TERMS}`);
    if (list.some((term) => term.length > MAX_TERM || plain(term) === "")) problems.push(`${key} has an entry that is not words, or is too long`);
    return list;
  };

  const on = oneOf("rule", { on: true, off: false, yes: true, no: false, true: true, false: false });
  const from = terms("from").map((name) => name.replace(/^(?:role:|@)/, ""));
  const anyone = from.some((name) => ["anyone", "everyone", "anybody"].includes(plain(name)));
  const about = terms("about");
  const unless = terms("unless");
  const source = oneOf("source", { mail: "mail", comment: "comment", any: null, both: null }, null);
  const overdue = oneOf("overdue", { yes: true, no: false, true: true, false: false, on: true, off: false }, false);
  const days = unquote(text("quiet_days"));
  const quiet = days === "" ? null : Number(days);
  if (quiet !== null && !(Number.isInteger(quiet) && quiet >= 1 && quiet <= MAX_QUIET_DAYS)) problems.push(`quiet_days is a whole number from 1 to ${MAX_QUIET_DAYS}`);
  const then = oneOf("then", { close: "close", "ask me": "ask_me" });
  const say = unquote(text("say"));
  if (then === "close" && say === "") problems.push("say is missing: it is what whoever asked is told");
  if (say.length > MAX_SAY || /[\u0000-\u001f\u007f\u2028\u2029]/.test(say)) problems.push(`say is one line of at most ${MAX_SAY} characters`);
  if (from.length === 0) problems.push("from is missing: name who asks, or say anyone");
  if (anyone && from.length > 1) problems.push("from is either anyone or a list of names");
  const loose = about.filter((term) => plain(term).length < 3 || plain(term).split(" ").every((word) => COMMON.has(word)));
  if (loose.length > 0) problems.push(`about has "${loose[0]}", which would match nearly any ask`);
  // `ask me` only ever keeps an ask for the person, so it may be as wide as they like.
  if (then !== "ask_me" && anyone && about.length === 0) problems.push("it would match every ask: name who asks, or what about");
  return { rule: { on: on === true, from: anyone ? null : from, about, source, quiet, overdue, unless, then, say }, problems };
}

/** A rule's name: its `title:`, its first heading, or its file's name. */
function nameOf(front, body, path) {
  const title = front?.lines.get("title");
  const heading = /^#[ \t]+(.+?)[ \t]*#*$/m.exec(body)?.[1];
  const file = path.split("/").at(-1).replace(/\.[a-z]+$/, "").replace(/[-_]+/g, " ");
  const said = [typeof title === "string" ? unquote(title) : "", heading ?? "", file].find((each) => each.trim() !== "");
  return said.trim().slice(0, MAX_NAME);
}

/** A rule note read: `{ name, on, …, problems }`. With any problem it settles nothing (`usable`). */
export function readRule(text, path) {
  const front = frontOf(text);
  const name = nameOf(front, front?.body ?? text, path);
  if (front === null) return { name, on: false, problems: ["it has no settings at the top"] };
  const unknown = [...front.lines.keys()].filter((key) => !SETTINGS.has(key) && !NOTE_LINES.has(key));
  const { rule, problems } = checked(Object.fromEntries([...front.lines].filter(([key]) => SETTINGS.has(key))));
  return { name, ...rule, problems: [...front.problems, ...unknown.map((key) => `"${key}" is not a setting of a rule`), ...problems] };
}

/** Whether a rule may settle anything. */
export const usable = (rule) => rule.on === true && rule.problems.length === 0;

/** What a rule matches and does, as one string: the same for two readings that would settle alike. */
export const shapeOf = ({ from, about, source, quiet, overdue, unless, then, say }) =>
  JSON.stringify([from === null ? null : from.map(plain).sort(), about.map(plain).sort(), source, quiet, overdue, unless.map(plain).sort(), then, say]);

const quoted = (value) => JSON.stringify(value);

/**
 * A rule's note written from what was said: `{ text, rule }`, or `{ problems }`. `kept` is the note as it stands, whose
 * own words under the settings stay; `said.also` is a line added under them.
 */
export function writeRule(said, { kept = null, path }) {
  const name = String(said.name ?? "").trim();
  const { rule, problems } = checked(said);
  if (name === "" || name.length > MAX_NAME || /[\u0000-\u001f]/.test(name)) problems.unshift(`name is the rule in a few plain words, at most ${MAX_NAME} characters`);
  if (problems.length > 0) return { problems };
  const list = (items) => items.map((item) => (/[,[\]"'#]/.test(item) ? null : item));
  if ([...(rule.from ?? []), ...rule.about, ...rule.unless].some((item) => list([item])[0] === null)) return { problems: ["names and words go without commas, quotes, brackets or #"] };
  const lines = [
    `rule: ${rule.on ? "on" : "off"}`,
    `from: ${rule.from === null ? "anyone" : rule.from.join(", ")}`,
    ...(rule.about.length > 0 ? [`about: ${rule.about.join(", ")}`] : []),
    ...(rule.source === null ? [] : [`source: ${rule.source}`]),
    ...(rule.quiet === null ? [] : [`quiet_days: ${rule.quiet}`]),
    ...(rule.overdue ? ["overdue: yes"] : []),
    ...(rule.unless.length > 0 ? [`unless: ${rule.unless.join(", ")}`] : []),
    `then: ${rule.then === "ask_me" ? "ask me" : "close"}`,
    ...(rule.say === "" ? [] : [`say: ${quoted(rule.say)}`]),
  ];
  const front = kept === null ? null : frontOf(kept);
  // Dates and whatever else Context wrote in the note stay; a `title:` gives way to the heading below.
  const others = front === null ? [] : [...front.lines].filter(([key, value]) => NOTE_LINES.has(key) && key !== "title" && typeof value === "string" && value !== "").map(([key, value]) => `${key}: ${value}`);
  const own = typeof said.said === "string" && said.said.trim() !== "" ? `${said.said.trim()}\n` : front === null ? "" : front.body.replace(/^\s*#[ \t]+.*(?:\r?\n|$)/, "").replace(/^\s+/, "");
  // `also` is a line of ours under whatever the note says.
  const words = typeof said.also === "string" ? `${own.trimEnd()}${own.trim() === "" ? "" : "\n\n"}${said.also}\n` : own;
  const text = `---\n${[...lines, ...others].join("\n")}\n---\n\n# ${name}\n${words === "" ? "" : `\n${words}`}`;
  // What was written is read back as any note is, so a rule can never be saved that would not be read the same.
  const again = readRule(text, path);
  if (again.problems.length > 0 || shapeOf(again) !== shapeOf(rule) || again.on !== rule.on) return { problems: again.problems.length > 0 ? again.problems : ["it could not be written as said"] };
  return { text, rule: again };
}
