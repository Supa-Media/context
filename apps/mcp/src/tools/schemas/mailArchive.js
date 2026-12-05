/** The agent mail archive. See `tools/mailArchive.js`. */
export function mailArchiveToolDefinitions() {
  return [
    {
      name: "mail_archive",
      title: "Archive agent mail",
      description:
        "Archive this workspace's agent mail and start it fresh, carrying open threads over: each note in a `<folder>/mail/` is copied whole, " +
        "byte for byte, to `archive/mail-<yyyy>-<mm>/<same path>` at the note's own visibility (team only where the note is team, else private), " +
        "and the live note keeps its words and only its open threads (waiting, open or answered), each line as written plus a line naming where " +
        "its earlier mail went, every join kept. A note whose open asks would count differently is left as it is and named. Archived mail is never " +
        "counted, scored, listed or woken on, and takes no new mail. dry_run is true by default and writes nothing: pass dry_run: false to archive. " +
        "A run archives at most limit notes (50) and names how many are left: call it again to go on; a note done is skipped, so running it again changes nothing. Owner only.",
      inputSchema: {
        type: "object",
        properties: {
          dry_run: { type: "boolean", description: "true (the default): count only, write nothing. false: archive." },
          prefixes: {
            type: "array",
            items: { type: "string" },
            description: 'Only these mail folders, such as ["areas/devops/mail/"]; every mail folder when left out.',
          },
          root: { type: "string", description: 'Where the copies go, "archive/mail-<yyyy>-<mm>/"; this month\'s when left out.' },
          limit: { type: "integer", description: "Notes one run archives, 1 to 200 (50 when left out); call again to go on with the rest." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
