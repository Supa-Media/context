/**
 * What `search` and `fetch` can do, as actions: orient's tool list and Tex's own fetch and search tools name them.
 *
 * ## Why this exists (Dev, 2026-12-13)
 *
 * Context offers six tools and fits every real tool inside them as an action, so a client approves one list that
 * never changes. write, manage and send carry `action` and their actions are rows (`tools/v2/actions.js`), listed by
 * name on every orient. search and fetch carry theirs in `args` and in the shape of the id: grep and glob are a flag
 * in search's args, a calendar day is a `calendar:` id. Orient showed those two as `args: object` with a hand-written
 * section 15,000 characters further down, and on Dec 13, 10:41 AM ET Tex read the top of that list and told a group
 * chat it had no grep or glob. "It's so important that we still show all the list of actions that someone can do,
 * even if we don't show all the arguments."
 *
 * So each route `v2SearchFetch.cjs` can take is a row here, named, with an example call and the args it takes, and
 * `hot` marks the few worth a line on the tool itself. Moved into the contract (Dev, 2026-12-13) so Tex's fetch tool, which
 * Tex reads every turn, names the same actions from the same checked list. `searchFetchActions.test.mjs` sends each row's example, with
 * every arg the row names, through the real translation: a row that no longer routes where it says, or an arg the
 * route refuses, fails it, and so does a route the translation gained that no row names.
 */
"use strict";


/** search's actions: one row a route of `translateSearch`. */
const SEARCH_ACTIONS = [
  {
    name: "notes",
    action: "notes",
    call: { query: "the dentist" },
    args: ["prefix", "from", "to"],
    hot: true,
    line: "the default: notes ranked by meaning and words; `prefix` a folder (prefix `archive/` searches the archive, left out of every other search); `from`, `to` (YYYY-MM-DD, at most 14 days) every note line naming each day",
  },
  {
    name: "grep",
    action: "grep",
    call: { query: "Dr. Patel", args: { grep: true } },
    args: ["prefix", "files", "regex", "case", "cursor", "limit"],
    hot: true,
    line: "args `{ grep: true }`: every line holding `query` exactly, with its line number, in every note you may read in one workspace, nothing ranked or left out; `regex: true` (ripgrep's syntax), `case: true`, `files` a glob to narrow the notes, `cursor` from the last answer to go on. Use it to find every mention, or to be sure something is not written down",
  },
  {
    name: "glob",
    action: "glob",
    call: { query: "projects/**/status.md", args: { glob: true } },
    args: ["prefix", "cursor", "limit"],
    hot: true,
    line: "args `{ glob: true }`: every note path `query` matches (`projects/**/status.md`, `*.md`), the whole workspace with `**`",
  },
  {
    name: "mail",
    action: "mail",
    call: { query: "from:planner budget", args: { mail: true } },
    args: ["cursor"],
    line: "args `{ mail: true }`: agent mail's messages in one workspace, newest first, each with its note and thread id; `from:<name>` and `to:<name>` in the query narrow it; `cursor` from the last answer to go on",
  },
  {
    name: "email",
    action: "email",
    call: { query: "from:landlord lease", args: { email: true } },
    args: ["account", "limit"],
    hot: true,
    line: "args `{ email: true }`: their Gmail, live, in Gmail's search syntax; `account` one connected address",
  },
  {
    name: "texts",
    action: "texts",
    call: { query: "dinner", args: { texts: true } },
    args: ["with", "since", "limit"],
    line: "args `{ texts: true }`: their iMessage and SMS texts, when their Mac backs them up; `with` a person, `since` a day",
  },
];

/** fetch's actions: one row a route of `translateFetch`. */
const FETCH_ACTIONS = [
  {
    name: "note",
    action: "note",
    call: { id: "projects/togather/status.md" },
    args: ["outline", "section", "lines", "mail", "full", "versions", "version", "structured"],
    hot: true,
    line: "a note path, or a project id like `SUPA-12`: the note; a long one by `outline: true`, then `section` (or `note.md#Heading`) or `lines: \"120-180\"`; `mail: true` its agent mail (`\"threads\"` lists its threads, a thread's id opens that one); `structured: true` returns JSON with the note body separate from display metadata (`metadata`, `body`, `partial`, `display`); `versions: true`, `version` its history",
  },
  {
    name: "notes:",
    action: "notes",
    call: { id: "notes:" },
    args: ["paths"],
    hot: true,
    line: "`notes:` with args `{ paths: [up to 100 note paths] }`: several notes in one call",
  },
  {
    name: "folder",
    action: "list",
    call: { id: "projects/" },
    args: ["query"],
    hot: true,
    line: "list a folder ending in `/`. For front matter pass `query:{where:{price:{lt:50}},sort:{price:'asc'},limit:10}`. Continue with query.cursor = nextCursor",
  },
  {
    name: "calendar:",
    action: "calendar",
    call: { id: "calendar:" },
    args: ["date", "days", "account"],
    hot: true,
    line: "`calendar:` with args `{ date: \"YYYY-MM-DD\", days, account? }`: their calendar that day and the days after, every connected account",
  },
  {
    name: "email:",
    action: "email",
    call: { id: "email:me@example.com/abc123", args: { attachment: "lease.pdf" } },
    args: ["attachment", "start", "summary"],
    hot: true,
    line: "`email:<address>/<id>`, from a search with `{ email: true }`: one email, live; `attachment` reads one of its files",
  },
  {
    name: "file",
    action: "file",
    call: { id: "files/lease.pdf" },
    args: ["from", "summary"],
    line: "a file path (PDF, Word, Excel, picture): the words in it; `from` the next part of a long one, `summary: { by, where, dates }` a CSV's totals",
  },
  {
    name: "sheet",
    action: "sheet",
    call: { id: "finance/budget.csv" },
    args: ["where", "sort", "last", "limit", "columns", "comments"],
    line: "a sheet (`.csv`): its rows as a table; `where`, `sort`, `last`, `limit`, `columns`, `comments`",
  },
  { name: "related", action: "related", call: { id: "projects/a.md", args: { related: true } }, args: ["limit"], line: "a note with args `{ related: true }`: the notes it links to, that link to it, and that are like it" },
  { name: "image", action: "image", call: { id: "projects/a.md", args: { image: "plan.png" } }, args: [], line: "a note with args `{ image: \"<file name>\" }`: one picture the note holds" },
  { name: "lists", action: "lists", call: { id: "projects/a.md", args: { lists: true } }, args: [], line: "a note with args `{ lists: true }`: its folder list blocks, filled in from the notes you can open" },
  { name: "meeting", action: "meeting", call: { id: "meetings/standup.md", args: { transcript: true } }, args: [], line: "a meeting note with args `{ transcript }`: with or without its transcript" },
  { name: "channel_day", action: "day", call: { id: "days/2026-12-01.md", args: { messages: true } }, args: [], line: "a channel's day note with args `{ messages }`: with or without its messages" },
  { name: "contact", action: "contact", call: { id: "people/ada.md", args: { activity: true } }, args: [], line: "a contact note with args `{ activity }`: with or without their activity" },
  { name: "history", action: "note", call: { id: "tex/history.ledger.json" }, args: ["before", "job", "lines", "section", "outline", "full", "structured"], line: "`tex/history.ledger.json`: the person's whole chat with Tex (`history.ledger.json` in a group chat's home: that chat's)" },
  { name: "render", action: "render", call: { id: "map:", args: { render: true } }, args: ["width", "height"], line: "a note or folder path, or `map:`, `mail:`, `home:`, with args `{ render: true, width? }`: a PNG of that page in the app as the person sees it" },
  { name: "meetings:", action: "meetings", call: { id: "meetings:" }, args: ["limit", "person", "query", "from", "to"], line: "`meetings:`: their meetings; `person`, `query` (words) and `from`, `to` (days) narrow them" },
  { name: "messages:", action: "messages", call: { id: "messages:" }, args: ["channel", "account", "limit"], line: "`messages:`: the days of their communications (Slack and other channels) you can see" },
  { name: "contacts:", action: "contacts", call: { id: "contacts:" }, args: ["limit"], line: "`contacts:`: their contacts" },
  { name: "activity:", action: "activity", call: { id: "activity:" }, args: ["limit"], line: "`activity:`: what people and AI clients changed lately" },
  { name: "changes:", action: "changes", call: { id: "changes:" }, args: ["limit", "reads"], line: "`changes:`: every recorded change, small ones too" },
  { name: "comments:", action: "comments", call: { id: "comments:" }, args: ["filter", "limit"], line: "`comments:`: the comments for you" },
  { name: "links:", action: "links", call: { id: "links:" }, args: [], line: "`links:`: every live share link in this workspace, what it opens and who it is for" },
  { name: "vault:", action: "vault", call: { id: "vault:" }, args: [], line: "`vault:`: the logins and secrets in the vault this person may use, by name (never their values)" },
  { name: "plugins:", action: "plugins", call: { id: "plugins:" }, args: [], line: "`plugins:`: the Obsidian plugins in this workspace" },
  { name: "access:", action: "access", call: { id: "access:" }, args: ["path", "workspaces"], line: "`access:`: what you may write where; `workspaces: true` the workspaces you reach" },
  { name: "apps:", action: "apps", call: { id: "apps:" }, args: [], line: "`apps:`: the apps they connect through Context" },
  { name: "apps:<app>", action: "app", call: { id: "apps:notion" }, args: ["tool", "arguments"], line: "`apps:<app>`: one app's tools; with args `{ tool, arguments }` runs a read" },
  { name: "texts:", action: "texts", call: { id: "texts:" }, args: ["limit"], line: "`texts:`: their text conversations, when their Mac backs them up" },
  { name: "texts:<id>", action: "texts", call: { id: "texts:abc" }, args: ["since", "before", "limit"], line: "`texts:<id>`: one text conversation" },
  { name: "chat:", action: "chat_spaces", call: { id: "chat:" }, args: ["account"], line: "`chat:`: their Google Chat spaces" },
  { name: "chat:<space>", action: "chat", call: { id: "chat:spaces/abc" }, args: ["limit", "account"], line: "`chat:<spaces/…>`: one Google Chat space, live; `chat:` with args `{ to }` (a work email) the direct message with that person" },
];

/** Every action label a row routes to, for the coverage check. */
const ROUTED_ACTIONS = {
  search: new Set(SEARCH_ACTIONS.map((row) => row.action)),
  fetch: new Set(FETCH_ACTIONS.map((row) => row.action)),
};

/** The rows of a tool, or null for one whose actions are not here. */
function searchFetchRows(tool) {
  return tool === "search" ? SEARCH_ACTIONS : tool === "fetch" ? FETCH_ACTIONS : null;
}

/** One row in full, for orient's manual. */
function rowLine(row) {
  const args = row.args.length ? ` Takes: ${row.args.join(", ")}.` : "";
  return `  - ${row.name} — ${row.line}.${args}`;
}

/** One row as `orient about: "<name>"` answers it: what it does, what it takes, and a call that works. */
function rowManual({ tool, row }) {
  return [
    `# ${row.name}`,
    `${tool}: ${row.line}.`,
    row.args.length ? `Also takes, in \`args\`: ${row.args.join(", ")}.` : "",
    `How to call it: \`${tool} ${JSON.stringify(row.call)}\``,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/** A row by its name, across both tools, for `orient about: "<name>"`. */
function findSearchFetchAction(name) {
  for (const [tool, rows] of [["search", SEARCH_ACTIONS], ["fetch", FETCH_ACTIONS]]) {
    const row = rows.find((candidate) => candidate.name === name);
    if (row) return { tool, row };
  }
  return null;
}

module.exports = { SEARCH_ACTIONS, FETCH_ACTIONS, ROUTED_ACTIONS, searchFetchRows, rowLine, rowManual, findSearchFetchAction };
