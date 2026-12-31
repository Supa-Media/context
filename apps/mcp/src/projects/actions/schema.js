/** The stable project ids backfill. See `projects/actions/number.js`. */
export function projectIdsToolDefinitions() {
  return [
    {
      name: "project_ids",
      title: "Number projects",
      description:
        "Assign missing project IDs in this workspace, oldest first, including archived projects. " +
        "Each note gets a stable id like SUPA-12, using the workspace prefix and next number. New projects get theirs on save. " +
        "A copy in the projects folders holding another project's id gets its own where it is certain which is the copy; otherwise both are named and neither changes. " +
        "Owner only. dry_run counts without writing. Repeat with the returned after value and the same options to continue. " +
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
