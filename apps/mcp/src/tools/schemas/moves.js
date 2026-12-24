/**
 * `search_notes` and `related_notes`, then the tools that move notes: `archive_note`, `move_note`, `move_notes`, `move_folder`.
 *
 * Part of `baseToolDefinitions` (`../schemas.js`), which concatenates these
 * families in the order the list has always had; moved verbatim.
 */

export function searchAndMoveToolDefinitions() {
  return [
    {
      name: "search_notes",
      title: "Search notes",
      description:
        "Search the user's notes, by their words and by their meaning, across every workspace " +
        "they can reach in one call. Reach for this whenever they mention a project, a person, a " +
        "client, a decision, a preference, or something they have written before — it is usually " +
        "already recorded somewhere they can see, and asking them to repeat it is the failure mode. " +
        "Ranked, so the best matches come first; returns matching paths with line snippets, and a " +
        "path that starts with @name/ is in that workspace (pass context: \"@name\" with the rest of " +
        "the path to read it). To search one workspace only, pass context: \"@name\"; pass a folder " +
        "prefix to narrow to one subtree of this one. Reuse the result for the session rather than " +
        "repeating the same search before every write. For a stretch of days (this week, the last week " +
        "of October, before the trip), pass from and to (YYYY-MM-DD, at most 14 days) instead of " +
        "listing dates in the query: it answers what every note says is on each day, across workspaces; " +
        "a query beside them narrows it to those words. For exact text, pass grep (a string, or a regex with regex: true) " +
        "instead of query: every matching line in this one workspace, with its line number; for note paths by pattern, glob.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          prefix: {
            type: "string",
            description: "Optional folder prefix that narrows results to one subtree",
          },
          boost: {
            type: "string",
            description: "Optional \"@name\": rank that workspace's notes first. Every workspace is still searched; it never narrows",
          },
          asker_text: {
            type: "string",
            maxLength: 4000,
            description:
              "Optional: the person's own latest message, word for word. Read only to tell whether they asked about their own things (my, I, me), so their own workspace's notes can rank first; never searched, kept or logged",
          },
          from: { type: "string", description: "First day of a range, YYYY-MM-DD: every note line naming a day in it" },
          to: { type: "string", description: "Last day of the range, YYYY-MM-DD, at most 14 days after from" },
          grep: { type: "string", description: "Instead of query: every line holding this text (or regex, with regex: true), in every note of this one workspace, with line numbers" },
          glob: { type: "string", description: "Instead of query: every note path matching this pattern in this one workspace, like projects/**/status.md or *.md" },
          mail: { type: "boolean", description: "true: search agent mail's messages for query instead of the notes, newest first; from:<name> and to:<name> in query narrow it" },
          files: { type: "string", description: "With grep: a glob the notes searched must match" },
          regex: { type: "boolean", description: "With grep: the pattern is a regular expression in ripgrep's syntax" },
          case: { type: "boolean", description: "With grep: match case exactly" },
          cursor: { type: ["string", "integer"], description: "With grep, glob or mail: where to go on from, as the last answer said" },
          limit: { type: "integer", description: "With grep: most lines (default 100, at most 500); with glob: most paths (default 200, at most 1,000)" },
        },
        required: [],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "related_notes",
      title: "Related notes",
      description:
        "The notes around one note, each with why: the notes it links to (linked_from_here), the " +
        "notes that link to it (links_here), and notes about the same names and things as its prose " +
        "(related_text). Linked notes come first. Use it after reading a note, to find what the " +
        "user wrote nearby before asking them, and before writing, to find notes worth linking. " +
        "A line saying the answer may be incomplete means some links or text could not be read yet.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string", description: "The note to start from, as read_note takes it" },
          limit: { type: "integer", description: "How many related notes to return: 1 to 25, default 10" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "archive_note",
      title: "Archive note",
      description:
        "Retract a note from its canonical location into this context's own archive folder, date-stamped and recoverable — there is no delete, and this is the safe way to pull something out of circulation. Links to it are rewritten to point into the archive, so nothing that referenced it breaks. Its own relative links usually keep their text and can break: check those and write them as paths from the workspace root. Only on contexts whose layout has an archive folder (`archive`, `4-archive`, `5-archive`); elsewhere it refuses and move_note follows the owner's conventions instead. Team archives remain team-visible; personal archives safely tighten to private. Pass expected_etag for team cleanup.",
      inputSchema: {
        type: "object",
        properties: {
          path: { type: "string" },
          expected_etag: { type: "string", description: "Required for team connections" },
        },
        required: ["path"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "move_note",
      title: "Move notes and folders",
      description:
        "Move or rename notes and folders. One: source and destination (a path ending in .md is a note, any other a folder; kind says which when the name cannot). Many in one call, whenever more than one thing moves, such as archiving finished projects to archive/projects/<name>: moves, a list of up to 100 notes and folders mixed. A list is checked whole first; if anything in it cannot move, nothing moves and the answer says which. Links to everything moved are rewritten across every note this connection can see, so references follow rather than breaking. A moved note's own relative links usually keep their text, so one to a note that did not move with it (`../../inbox/a.md`) can break: check those and write them as paths from the workspace root. Private overrides are preserved and privacy is never implicitly reduced; a team note moved by personal access into a private-default folder safely becomes private. dry_run only checks. One note into another workspace: source_context and destination_context.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "The note or folder to move, for one move" },
          destination: { type: "string", description: "Its new path" },
          kind: { type: "string", enum: ["note", "folder"], description: "Only when the path does not say: a note ends in .md" },
          moves: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            description: "Instead of source and destination: every note and folder to move, in one call",
            items: {
              type: "object",
              properties: {
                source: { type: "string" },
                destination: { type: "string" },
                kind: { type: "string", enum: ["note", "folder"] },
                expected_source_etag: { type: "string" },
              },
              required: ["source", "destination"],
              additionalProperties: false,
            },
          },
          dry_run: { type: "boolean", description: "When true, check everything and change nothing" },
          source_context: {
            type: "string",
            description:
              'Optional source context, as "@name". Use with destination_context to move one note between workspaces.',
          },
          destination_context: {
            type: "string",
            description:
              'Optional destination context, as "@name". Cross-context moves require write access in both contexts.',
          },
          expected_source_etag: {
            type: "string",
            description: "Optional etag from read_note for a conflict-safe move of one note",
          },
        },
        required: [],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "move_notes",
      title: "Move notes in batch",
      description:
        "Preflight or apply an all-or-rollback batch of up to 100 independent note moves. Links to every moved note are rewritten across the notes this connection can see. A moved note's own relative links usually keep their text and can break: check those and write them as paths from the workspace root. Set dry_run=true to validate every source, etag, destination, conflict, and scope without changing data. Cycles and destination/source overlap are rejected.",
      inputSchema: {
        type: "object",
        properties: {
          moves: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: {
                source: { type: "string" },
                destination: { type: "string" },
                expected_source_etag: { type: "string" },
              },
              required: ["source", "destination"],
              additionalProperties: false,
            },
          },
          dry_run: { type: "boolean", description: "When true, return the validated plan only" },
        },
        required: ["moves"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "move_folder",
      title: "Move folder",
      description:
        "Move or rename a folder tree after preflighting every destination. Links into the folder are rewritten to follow it. Relative links inside its notes usually keep their text: those between its own notes still work, but one that leaves the folder (`../../inbox/a.md`) can break when the folder's depth or parent changes. After a move, check those and write them as paths from the workspace root. A folder is moved in one step whatever its size: every app shows it at its new name at once and storage copies behind it; a folder above 100 objects is refused, with a reason, when that queue cannot take it yet. Private overrides are preserved and privacy is never implicitly reduced.",
      inputSchema: {
        type: "object",
        properties: {
          source: { type: "string", description: "Existing folder prefix" },
          destination: { type: "string", description: "New folder prefix" },
          dry_run: { type: "boolean", description: "When true, validate and return the move plan only" },
        },
        required: ["source", "destination"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      // Never listed (`UNLISTED_TOOLS`) and refused to any caller but `manage move`'s own fan-out (`moveItems.js`).
      name: "move_folders",
      title: "Move folders in one step",
      description: "Internal to manage move; not callable.",
      inputSchema: {
        type: "object",
        properties: {
          moves: {
            type: "array",
            minItems: 1,
            maxItems: 100,
            items: {
              type: "object",
              properties: { source: { type: "string" }, destination: { type: "string" } },
              required: ["source", "destination"],
              additionalProperties: false,
            },
          },
        },
        required: ["moves"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
