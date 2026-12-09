/** The stable project ids backfill. See `tools/projectIds.js`. */
export function projectIdsToolDefinitions() {
  return [
    {
      name: "project_ids",
      title: "Number projects",
      description:
        "Give every project in this context that has no `id:` a stable id (the workspace's name in capitals and the next number, like SUPA-12), oldest " +
        "first, the archive included. Only an `id:` line is written into each project's own note. New projects get theirs when they are saved; this is the " +
        "pass for projects made before. dry_run: true only counts. Owner only. A long context answers in passes: call again until none is left. " +
        "With path, gives that one note its id instead, wherever it sits: the id is what makes a note (or, in a folder's front note, its folder) a project. " +
        "Any writer can do the same by saving the note with an `id:` line left blank. " +
        "With lifecycles: true, writes each project folder that has none its lifecycle.csv instead (a copy of the nearest one above it, brief step " +
        "active), as a new project gets on its first save; dry_run: true counts first. A lifecycle.csv already there is never touched.",
      inputSchema: {
        type: "object",
        properties: {
          dry_run: { type: "boolean", description: "Count the projects with and without an id, and write nothing." },
          path: { type: "string", description: "One note to make a project: it gets the next id, or answers with the one it has." },
          lifecycles: { type: "boolean", description: "Write a lifecycle.csv into every project folder that has none, instead of numbering." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
