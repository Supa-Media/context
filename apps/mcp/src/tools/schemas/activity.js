/**
 * `migrate_storage_layout`, `read_activity` and `list_changes`.
 *
 * Part of `baseToolDefinitions` (`../schemas.js`), which concatenates these
 * families in the order the list has always had; moved verbatim.
 */

export function activityToolDefinitions() {
  return [
    {
      name: "migrate_storage_layout",
      title: "Migrate storage layout",
      description:
        "Owner-only maintenance: copy legacy Context-owned hidden objects into the consolidated .context tree in a resumable batch; after the copy is verified, cleanup=true removes the legacy copies.",
      inputSchema: {
        type: "object",
        properties: {
          batch_size: { type: "integer", minimum: 1, maximum: 8, description: "Objects to process in this call; default 8" },
          cleanup: { type: "boolean", description: "Remove verified legacy copies; allowed only after copying completes" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      name: "read_activity",
      title: "Read activity",
      description:
        "Read this context's activity: what people and AI clients have changed lately, newest " +
        "first, in sentences rather than log lines. Backed by activity.md at the root of the " +
        "bucket, filtered to what this connection may see. Use it to catch up before working, " +
        "and to avoid redoing something a colleague's client already did.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 200, description: "Default 30" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "list_changes",
      title: "List changes",
      description:
        "List every recorded change, including ones activity.md judges too small to mention, as " +
        "immutable records filtered to paths visible to this connection. A record carries the " +
        "action, the paths and who made the change; a remember_fact record also carries the fact " +
        "that was saved and the line it replaced, which is where an agent's provenance lives. No " +
        "other record holds note content. Prefer read_activity for catching up; this is the trail.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 20" },
          reads: {
            type: "boolean",
            description:
              "Also list the notes AI clients read in the last 7 days, and which client read each, " +
              "for tracing who opened what. Default false.",
          },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "list_comments",
      title: "List comments for you",
      description:
        "List the comments for you in this workspace: each thread where someone mentioned you, started a thread on a " +
        "note you own, replied in a thread you commented in, or wrote on a note you subscribed to. One line per thread, " +
        "newest first: the note's id and its path now, the quoted words, the comment, who and when, and whether it is " +
        "unread. An item stays unread until you reply in the thread or it is resolved; listing it never reads it.",
      inputSchema: {
        type: "object",
        properties: {
          filter: { type: "string", enum: ["all", "unread", "mentions", "subscribed"], description: "Default all." },
          limit: { type: "integer", minimum: 1, maximum: 100, description: "Default 30" },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "agent_proposals",
      title: "Your proposals",
      description:
        "Your changes to a project's rank, owner, status or area that wait for a person (fetch proposals:), each with " +
        "its id and whether it was approved, declined or is still waiting. Pass withdraw: <id> to take one back. Only a " +
        "person approves, in the Context app; give them the note's link.",
      inputSchema: {
        type: "object",
        properties: { withdraw: { type: "string", description: "A proposal's id, to take it back." } },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
