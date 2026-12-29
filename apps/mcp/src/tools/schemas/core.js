/**
 * `orient`, ChatGPT's `search` and `fetch`, `scope_info`, `list_notes` and `read_note`.
 *
 * Part of `baseToolDefinitions` (`../schemas.js`), which concatenates these
 * families in the order the list has always had; moved verbatim.
 */

import { queryNotes } from "../../../../../packages/sdk/queryNotes.js";

export function coreToolDefinitions() {
  return [
    {
      name: "orient",
      title: "Orient in your context",
      description:
        "CALL THIS FIRST, once per session, before answering anything about the user's own work. " +
        "One cheap call returns their front page, what they touched most recently, and a map of " +
        "every folder with note counts — so you know what already exists instead of guessing. " +
        "Everything else here is easier to use well afterwards.",
      inputSchema: {
        type: "object",
        properties: {
          tools: {
            type: "boolean",
            description:
              "true adds the live list of every tool you may call and its arguments, which can be newer " +
              "than your app's copy. Shown anyway when your copy is out of date.",
          },
          about: {
            type: "string",
            description:
              "Optional. One part of the manual instead of the overview: \"tools\" for every tool and action " +
              "with its arguments, an action's name (e.g. \"move\") for that action in full, \"access\" for " +
              "what you may write where, \"website\" for building the site, \"pages\" for the .page.md format, \"health\" for how tidy it is, \"roster\" for who holds each area and which bots work here, \"obligations\" for each bot's obligations opened and fulfilled over 24h and 7d with stall flags, \"org\" for your positions, mail rules and where lessons go in this organization.",
          },
          since: {
            type: "string",
            description:
              "Optional. The orient_mark an earlier orient ended with: answers with only what changed since then, " +
              "much shorter and faster than the overview. Use it to orient again in the same session.",
          },
          area: {
            type: "string",
            description:
              "Optional. An area's folder (e.g. \"areas/finance\"): orient in that one area, as the bot that holds it: its owner, " +
              "modes and what they ask, metric, approval rules, notes, mail, attached projects and where to write.",
          },
          for: {
            type: "string",
            description:
              "Optional. A person or bot (e.g. \"@seyi\"): every area they hold or help in, with each one's modes, metric and rules, " +
              "for a bot that acts for them.",
          },
          check: {
            type: "boolean",
            description:
              "Optional, with for naming a bot. true is a bot's cheap check-in: one line when nothing is new, or what is new and its path.",
          },
          work: { type: "boolean", description: "With for and check, return this bot's work as JSON. Follow nextPage with workPage. Fetch each note before acting." },
          workPage: { type: "string", description: "With work, pass nextPage to continue the same snapshot." },
          workSnapshot: { type: "string", description: "With work, pass the last complete snapshot and cursor for a short unchanged reply." },
          block: { type: "object", description: "With work: park a task on who it waits on, or done: true for a comment that needs no reply.", properties: { id: { type: "string" }, version: { type: "string" }, on: { type: "string" }, until: { type: "number" }, done: { type: "boolean" } }, additionalProperties: false },
          wait: {
            type: "number",
            description:
              "Optional, with check. Seconds, at most 120, to hold the check-in until something new is owed to the bot (a long-poll, " +
              "for a bot on a local runner): it answers the moment an ask arrives, or with nothing new when the time is up.",
          },
          cursor: {
            type: "string",
            description:
              "Optional, with check. The cursor your last check-in ended with: the answer adds what reached you since then and is no " +
              "longer waiting (answered, closed or dropped), so a bot that was offline replays what it missed.",
          },
          all: {
            type: "boolean",
            description: "Optional, with area. true lists every mail thread there, closed ones too; without it only open threads are listed.",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    // ChatGPT's ordinary chats can invoke exactly two tools on a custom
    // connector: ones named `search` and `fetch`, in OpenAI's deep-research
    // shape. These are `search_notes` and `read_note` wearing that contract —
    // see the doc block on `toolOpenAiSearch`. Their descriptions are written
    // for the model deciding whether to reach for this connector at all.
    {
      name: "search",
      title: "Search memory",
      description:
        "Search the user's own memory: their notes about their projects, people, decisions, " +
        "preferences and past work. The first place to look for any question about the user — " +
        "the answer is usually already written down here. Returns results whose id can be " +
        "passed to fetch for the full note. For their email, pass args { email: true }: it searches " +
        "their Gmail live, with Gmail search syntax in query; no mail is automatically copied into their notes. " +
        "For a stretch of days (this week, the last week of October, before the trip), pass args { from, to } as " +
        "YYYY-MM-DD, at most 14 days, instead of listing dates in query: it answers every note line naming each day, " +
        "across their workspaces; words in query narrow it. For exact text, like grep, pass args { grep: true }: query is the " +
        "text (or a regex, with regex: true) and every matching line in one workspace comes back with its line number, " +
        "nothing ranked or left out. For note paths by pattern, like glob, pass args { glob: true } with query like projects/**/status.md.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          args: {
            type: "object",
            description: "Optional. prefix: a folder to search within; the archive is left out of every other search, so prefix archive/ searches it. from, to: a range of days, YYYY-MM-DD. email: true searches their email. grep: true finds every line holding query exactly (with regex, case, files: a glob, cursor, limit); glob: true lists note paths matching query (with cursor, limit). orient lists the rest.",
          },
        },
        required: ["query"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "fetch",
      title: "Fetch note",
      description:
        "Fetch one note from the user's memory, by the id a search result returned. Long note: args outline, then section or lines.",
      inputSchema: {
        type: "object",
        properties: {
          id: {
            type: "string",
            description:
              "A note path or search result id; a file path (a PDF, Word, Excel or picture file, such as an email attachment a note links) returns the words in it; " +
              "a folder path (ending in /) lists it; tex/history.ledger.json is the person's whole chat with Tex, as Tex sees it, and history.ledger.json in a group chat's home is that chat's; orient lists the other ids " +
              "(meetings:, messages:, contacts:, activity:, changes:, comments:, links:, vault:, apps:, and email:<address>/<id> from an email search); " +
              "notes: with args { paths: [up to 100 note paths] } reads several notes in one call.",
          },
          args: {
            type: "object",
            description: "Optional. e.g. mail, transcript, image, lists, related (with limit: the notes linked to, from and like this one), limit, render. orient lists what each id takes.",
          },
        },
        required: ["id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "scope_info",
      title: "Show write access",
      description:
        "Show team-writable folder defaults and the access model. Optionally inspect a proposed path. Personal connections receive its effective visibility; team connections receive only the folder default so private note existence is never disclosed.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "Optional note or destination path to inspect" },
          workspaces: {
            type: "boolean",
            description:
              "Set true to also list, as a JSON block, the workspaces this connection reaches: slug, role, personal or shared, and which one it is connected to.",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "list_notes",
      title: "List notes",
      description:
        "List paths or query a folder's properties. " +
        "Use it to open up an area that orient only summarized — a project folder's contents, " +
        "what is sitting unfiled in inbox — before deciding something has not been written down.",
      inputSchema: {
        type: "object",
        properties: {
          query: queryNotes.schema,
          prefix: { type: "string", description: "Folder prefix to list under; omit for everything." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "read_note",
      title: "Read note",
      description:
        "Read one of the user's notes in full — the paths come from orient, list_notes, or " +
        "search_notes. Returns its content and an etag; pass that etag back to write_note so a " +
        "concurrent edit is detected instead of silently overwritten. " +
        "Pass mail: true to read only the note's mail (what agents working on it sent each other) instead of the note: " +
        "with your mailbox, just what is new for you; mail: \"all\" for all of it. " +
        "For a long note, read only part of it: outline: true for its headings with line ranges and sizes, " +
        "section: \"Heading\" (or \"Parent > Heading\", or a heading's line) for one heading and everything under it, " +
        "lines: \"120-180\" for a range. A part's etag ends in ;part: save that part back with write_note's section or edits, never as the whole note. " +
        "structured: true returns JSON with metadata (the header fields), body (the note's own text separate from display lines) and partial, instead of the plain header and text. " +
        "versions: true lists its recent versions; version: \"<etag>\" reads one.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "e.g. 'projects/togather/status.md'" },
          outline: {
            type: ["boolean", "object"],
            description: "Optional. true: the note's headings, each with its line range, size and how many headings sit under it. { depth: 3 } lists deeper headings too.",
            properties: { depth: { type: "integer", minimum: 1, maximum: 6 } },
            additionalProperties: false,
          },
          section: {
            type: ["string", "integer"],
            description: "Optional. One heading and everything under it: its text (\"Decisions\"), a path (\"Plan > Risks\", \\> for a literal >), or the line it starts on.",
          },
          lines: {
            type: ["string", "integer"],
            description: "Optional. A range of the note's lines, 1-based: \"120-180\", or \"412-\" to the end. The outline and a part's more: line give them.",
          },
          full: {
            type: "boolean",
            description: "Optional. true: the whole note however long it is. A fetch of a long note otherwise gives its outline and first part.",
          },
          structured: {
            type: "boolean",
            description:
              "Optional. true: return one JSON object { metadata, body, partial, display } with the note body separate from display metadata (header lines, sync, routine brief, mail footer, identity hint, waiting line, app link, fetch cap). body is the stored text byte-for-byte for a whole read; partial is true for a capped or part read. Default output is unchanged.",
          },
          mail: {
            type: ["boolean", "string"],
            // "true" too: an app whose copy of this tool predates mail sends
            // the footer's `mail: true` as text.
            description:
              "Read the note's mail instead of its text. true: what is new for your mailbox (all of it without one); \"all\": every message; \"threads\": its open threads (closed: true for closed ones); a thread's id (\"t_8f2\"): that thread's messages.",
          },
          closed: { type: "boolean", description: "Only with mail: \"threads\". true: the closed threads instead of the open ones." },
          next: { type: "string", description: "Only with mail: \"threads\" or a thread's id: where to go on from, as the last answer said." },
          before: {
            type: "integer",
            minimum: 1,
            description: "Only for a chat's history file (tex/history.ledger.json, or history.ledger.json in a group chat's home): the entries before this seq, to page back (each answer names the next one as view.before).",
          },
          job: {
            type: "string",
            description: "Only for a chat's history file (tex/history.ledger.json, or history.ledger.json in a group chat's home): just the entries a background job wrote (its id, from a job entry).",
          },
          versions: {
            type: "boolean",
            enum: [true],
            description: "Optional. true: the note's recent versions, newest first, each with its etag, when it was saved and how many lines it had.",
          },
          version: {
            type: "string",
            description: "Optional. One earlier version's etag, from versions: true: that version's text.",
          },
        },
        required: ["path"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "read_notes",
      title: "Read notes",
      description:
        "Read several of the user's notes in one call: up to 100 paths, looked up together. Each note comes back as its own part, " +
        "exactly as read_note returns it (content and etag), or with error: not found. Use it instead of several read_note calls.",
      inputSchema: {
        type: "object",
        properties: {
          paths: {
            type: "array",
            items: { type: "string" },
            minItems: 1,
            maxItems: 100,
            description: "Note paths, e.g. ['projects/togather/status.md', 'areas/health/plan.md']",
          },
        },
        required: ["paths"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "evaluate_lists",
      title: "Evaluate folder lists",
      description:
        "Evaluate every Folder list block in one note against the notes this connection can currently open. " +
        "Returns selected rows without hidden-note counts; use read_note when you need the source block itself.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "A visible Markdown note containing Folder list blocks." },
        },
        required: ["path"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
  ];
}
