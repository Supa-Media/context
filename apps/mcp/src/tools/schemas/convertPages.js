/** Pages turned into notes. See `tools/convertPages.js`. */
export function convertPagesToolDefinitions() {
  return [
    {
      name: "convert_pages",
      title: "Turn pages into notes",
      description:
        "Turn this workspace's pages (`.page.md`) into plain notes. A note is named `<name>.md`, or `<name>-2.md` if that is taken. Each page's text is " +
        "first copied as it is to `archive/pages/<same path>`, never wider than the page; the note keeps the page's history, comments and access; and an " +
        "old link opens the note for whoever may read it. dry_run is true by default and writes nothing: pass dry_run: false to convert. A run stops " +
        "at limit pages and names how many are left: call it again to go on; running it twice changes nothing more. undo: true puts converted pages " +
        "back from their copies, leaving any note edited since. Owner only.",
      inputSchema: {
        type: "object",
        properties: {
          // No `type`: a declared boolean has the text "false" read as false (`argumentCoercion.cjs`), which would start a real run.
          dry_run: { enum: [true, false], description: "true (the default): say what would change, write nothing. false: do it." },
          paths: { type: "array", items: { type: "string" }, description: "Only these pages, by their .page.md paths, at most 100; every page when left out." },
          limit: { type: "integer", description: "Pages one run changes at most, 1 to 100 (20 when left out)." },
          undo: { type: "boolean", description: "true: put converted pages back as they were, instead of converting." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
