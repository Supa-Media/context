/**
 * What a row may be recorded as waiting on (SUPA-473). A bot picks one of these and names which one; it no longer writes a
 * reason of its own (Seyi, 2026-12-26: "we have to limit the options and make the llm choose from a list of valid
 * options"). That night two bots had blocked work "until a helper is available", which hid it for up to a day while a
 * helper freed minutes later. That isn't on the list, so there is nothing to recognise in anybody's words.
 *
 * Copied into the box beside `work.mjs` (`Dockerfile`), and read by the coordinator's tools and Antigravity's too.
 */
export const WAITS_ON = Object.freeze(["person", "bot", "date", "pull_request", "check"]);

/** How each is named, as the tools and the refusals say it. */
export const WHICH = "person: their @handle; bot: its name; date: YYYY-MM-DD, or YYYY-MM-DDTHH:mm:ssZ for a time; pull_request: owner/name#123; check: the link of its GitHub Actions run";

const REPO = "[A-Za-z0-9_.-]{1,100}/[A-Za-z0-9_.-]{1,100}";
const FORMS = {
  person: /^@[a-z0-9][a-z0-9._-]{0,63}$/i,
  bot: /^[a-z0-9][a-z0-9 '._-]{0,63}$/i,
  pull_request: new RegExp(`^(${REPO})#([1-9]\\d{0,8})$`),
  check: new RegExp(`^https://github\\.com/(${REPO})/actions/runs/(\\d{1,20})(?:[/?#]\\S*)?$`),
};

const refused = (hint) => Object.assign(Error("Blocker refused"), { hint });
const plain = (name) => String(name ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/** A calendar date, or a time in UTC, that really exists. */
export function validDate(value) {
  const match = /^(\d{4}-\d{2}-\d{2})(?:T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?Z)?$/.exec(value);
  if (!match) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(match[1]);
}
const endOf = (date) => Date.parse(date.length === 10 ? date + "T23:59:59Z" : date);

/**
 * `work blocked KEY KIND WHICH DEADLINE TRIED` as `{ on, due }`: the name kept with the row and when it is looked at
 * again. Throws when it isn't one of the kinds, doesn't name one, or names the bot itself (`self`).
 */
export function blockerOf(words, { self = "", now = Date.now() } = {}) {
  const [kind, which, deadline, tried] = words.map((word) => String(word).trim());
  if (words.length !== 4 || !WAITS_ON.includes(kind) || !which || !tried || !validDate(deadline)) throw Error("Blocker required");
  if (kind === "date") {
    if (!validDate(which)) throw Error("Blocker required");
    if (endOf(which) <= now) throw refused("That date has passed, so this isn't waiting on it. Do the work, or leave it on your list.");
    return { on: which, due: endOf(which) };
  }
  if (!FORMS[kind].test(which)) throw Error("Blocker required");
  if (kind === "bot" && plain(which) === plain(self)) throw refused("That is you, so this isn't waiting on anybody. Do the work, or leave it on your list: it is started when a thread is free.");
  return { on: which, due: endOf(deadline) };
}

/**
 * Why a pull request or a run isn't one to wait on, asked of GitHub with `gh`, or null: it is done, or there is none. A
 * read that fails for any other reason holds nothing up.
 */
export async function overAlready(kind, which, gh) {
  const [, repo, number] = FORMS[kind]?.exec(which ?? "") ?? [];
  if (!number) return null;
  const pull = kind === "pull_request";
  const result = await gh(pull ? ["pr", "view", number, "-R", repo, "--json", "state", "-q", ".state"] : ["run", "view", number, "-R", repo, "--json", "status", "-q", ".status"]);
  const said = String(result.out ?? "").trim().toLowerCase();
  if (!result.ok) return /could not resolve to a pullrequest|http 404/i.test(result.error ?? "") ? `GitHub has no such ${pull ? "pull request" : "run"}. Name the one it waits on.` : null;
  if (pull ? ["merged", "closed"].includes(said) : said === "completed") return `That ${pull ? "pull request" : "run"} is already ${said}, so this isn't waiting on it. Do the next step, or leave it on your list.`;
  return null;
}
