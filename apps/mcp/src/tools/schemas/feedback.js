/** The problem-report tool. See `tools/reportProblem.js`. */
export function feedbackToolDefinitions() {
  return [
    {
      name: "report_problem",
      title: "Report a problem",
      description:
        "Report a problem with Context itself to the people who build it: a tool that failed or returned something wrong, an error message, behaviour that contradicts what a tool's description promises. " +
        "Send it when you hit such a problem; you do not need to ask first. Describe what you called, what you expected, what happened instead, and any error text, in plain words. " +
        "Never include note contents, note or folder paths, names, email addresses or anything else from the person's workspace: say 'a note in a team folder', not its path or text. " +
        "Not for problems with the person's own notes or requests for help; answer those yourself. Counts toward the person's limit of 10 reports a day. " +
        "By text, when the person wants to report a bug: write what went wrong in a few plain sentences as the message, and pass share_texts true so your recent texts with them go too. " +
        "They are shown the exact report and must give it a 👍 or say yes before anything is sent; nothing goes to the team without it.",
      inputSchema: {
        type: "object",
        properties: {
          message: {
            type: "string",
            description: "What went wrong, in plain words, up to 4,000 characters. No note contents, paths or personal details.",
          },
          share_texts: {
            type: "boolean",
            description:
              "By text with Tex only: also send the last few messages between you and the person, once they give the report a 👍 or say yes. Refused from any other AI.",
          },
        },
        required: ["message"],
        additionalProperties: false,
      },
      // Changes nothing in any workspace, so every connection is offered it; it
      // does send text outside Context, which `openWorldHint` says.
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: true },
    },
    {
      name: "answer_report",
      title: "Answer a bug report",
      description:
        "Context's staff only. Answer one bug report by its reference: Tex texts your reply to the person who filed it, on their own line, " +
        "at their next check-in, and the report is marked answered once it is delivered. It waits for a person's yes to the exact reply first. " +
        "One answer per report. The reply is texted exactly as written: one or two plain sentences, what was fixed or what happens next, " +
        "no internal links, ids or other people's details. For a report from staff or an internal one, pass text: false to close it " +
        "(mark it answered now) without texting anyone; no message is needed then and nothing waits for a yes.",
      inputSchema: {
        type: "object",
        properties: {
          reference: { type: "string", description: "The report's 32-character reference (the bug-reports sheet's reference column)." },
          message: { type: "string", description: "The reply they will read, up to 600 characters. Not needed with text: false." },
          text: { type: "boolean", description: "false closes the report without a text (a staff or internal report). Default true." },
        },
        required: ["reference"],
        additionalProperties: false,
      },
      // It changes no workspace; it texts a person outside the call, after a yes.
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: true },
    },
  ];
}
