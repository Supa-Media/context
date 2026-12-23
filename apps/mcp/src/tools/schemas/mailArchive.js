/** The agent mail archive. See `tools/mailArchive.js`. */
export function mailArchiveToolDefinitions() {
  return [
    {
      name: "mail_archive",
      title: "Archive agent mail",
      description:
        "Move this workspace's mail threads that have been closed for a week or more out of their live notes: each thread's lines go, as written, " +
        "to the note's copy at `archive/mail-<yyyy>-<mm>/<same path>` (`<path>--2.md` once that is full), at the note's own visibility (team only where " +
        "the note is team, else private), and everything else in the live note stays as it is, open and recently closed threads and every join included. " +
        "A note whose other threads would read differently is left as it is and named. Archived mail is never counted, scored, listed or woken on, and " +
        "takes no new mail. dry_run is true by default and writes nothing: pass dry_run: false to archive. One call archives at most limit notes (2) " +
        "and names how many are left: call it again to go on. status: true reads no note and says how many are left and the open asks across the workspace's mail. " +
        "bot_pairs: true instead moves bot-to-bot mail into one note per pair of bots, " +
        "inbox/mail/direct/bot-<a>--bot-<b>.md: both halves (bots/<owner>/<b>/mail/<a>.md and bots/<owner>/<a>/mail/<b>.md) merged line by line by time, " +
        "thread ids and open asks kept, each half left as a pointer; dry_run and limit (pairs, 20) work the same. areas: true moves every area's old mail " +
        "out of its area (areas take no mail): each <area>/mail/<name>.md is kept whole in the archive, its open threads go to the bot pair or group note " +
        "they would be written in today (thread ids and open asks kept), and the note is left as a pointer; dry_run and limit (notes, 20) work the same. Owner only.",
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
          limit: { type: "integer", description: "Notes one run archives at most, 1 to 200 (2 when left out); a run may stop sooner, and says so. Call again to go on with the rest." },
          bot_pairs: { type: "boolean", description: "true: move bot-to-bot mail into one note per pair (inbox/mail/direct/bot-<a>--bot-<b>.md) instead of archiving; takes dry_run and limit." },
          areas: { type: "boolean", description: "true: move every area's old mail out of its area (archive, open threads to pair and group notes, a pointer left) instead of archiving; takes dry_run and limit." },
          status: { type: "boolean", description: "true: read no note, write nothing; say how many mail notes still hold threads closed for a week and the open asks across the workspace's mail." },
          rows: { type: "string", enum: ["status", "check"], description: 'Agent Mail\'s rows instead of archiving, writing nothing: "status" says how far their fill is; "check" compares one page of rows with the notes and answers differ (0 when they agree) and next.' },
          cursor: { type: "string", description: 'With rows: "check", the next value the last check answered, for the following page.' },
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
}
