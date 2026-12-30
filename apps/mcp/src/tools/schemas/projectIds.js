/** The stable project ids backfill. See `tools/projectIds.js`. */
export function projectIdsToolDefinitions() {
  return [
    {
      name: "project_ids",
      title: "Number projects",
      description:
        "Give every project in this context that has no `id:` a stable id (the workspace's name in capitals and the next number, like SUPA-12), oldest " +
        "first, the archive included. Only an `id:` line is written into each project's own note. New projects get theirs when they are saved; this is the " +
        "pass for projects made before. dry_run: true only counts. Owner only. A long context answers in passes: use the returned after value to continue with the same options. " +
        "Use path alone, without dry_run or lifecycles, to give one note its id wherever it sits: the id is what makes a note (or, in a folder's front note, its folder) a project. " +
        "Any writer can do the same by saving the note with an `id:` line left blank. " +
        "With lifecycles: true, writes each project that has none its lifecycle.csv instead (a copy of the nearest one above it, brief step " +
        "active), as a new project gets on its first save; dry_run: true counts first. A lifecycle.csv already there is never touched.",
      inputSchema: {
        type: "object",
        properties: {
          after: { type: "string", description: "Continuation from the previous pass. Omit on the first call and with path." },
          dry_run: { type: "boolean", description: "Count the projects with and without an id, and write nothing." },
          path: { type: "string", description: "One note to make a project. It gets the next id or answers with the one it has. Omit dry_run and lifecycles." },
          lifecycles: { type: "boolean", description: "Write a lifecycle.csv for every project that has none, instead of numbering." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
