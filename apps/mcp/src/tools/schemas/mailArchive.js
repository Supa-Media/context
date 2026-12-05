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
        "One call archives at most limit notes (40), stopping sooner once it has read its share of mail, of memory or of time, and names how many are left: " +
        "call it again to go on; a note done is passed over unread, so running it again changes nothing. A note left as it is is listed in " +
        "archive/mail-<yyyy>-<mm>/left-as-is.md and passed over unread until it changes. status: true reads no mail note and says how many " +
        "are left and the open asks across the workspace's mail. Owner only.",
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
          limit: { type: "integer", description: "Notes one run archives at most, 1 to 200 (40 when left out); a run may stop sooner, and says so. Call again to go on with the rest." },
          status: { type: "boolean", description: "true: read no mail note, write nothing; say how many mail notes still hold closed threads, how many were left as they are, and the open asks across the workspace's mail." },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
