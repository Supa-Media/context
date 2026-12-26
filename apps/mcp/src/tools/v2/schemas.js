/**
 * The v2 tools that are new names: `write`, `manage` and `send`, and `send_to_human`, which is `write mail` to a person
 * with the creed first (`../notes/humanLine.js`; SUPA-493).
 *
 * With `orient`, `search` and `fetch` (in `../schemas/core.js`) they are the
 * whole advertised surface (decided 2026-10-16,
 * docs/decisions/gateway-protocol/six-tools.md). Each takes an `action` and an
 * open `args` object, so a capability added next year is a new action the
 * gateway validates, not a new argument a client's frozen copy of this schema
 * would strip. `orient` carries the live manual of every action.
 *
 * The split is by risk, so a client can ask a person before the riskier ones:
 * `write` adds or changes content, `manage` changes something Context can
 * undo (where a note lives, who sees it), `send` does something Context
 * cannot take back (an email sent, an outside API called).
 */

import { CREED } from "./creed.js";

/** The open object every action's own arguments travel in. */
const ARGS = {
  type: "object",
  description:
    "The action's own arguments. orient lists every action and what it takes, and that list is newer " +
    "than this description.",
};

const words = (description) => ({ type: "string", description });

export function v2ToolDefinitions() {
  return [
    {
      name: "send_to_human",
      title: "Send to a human",
      description:
        "Send a bot's ask or answer to a person: the one way to mail a human here. Fill it in in this order. creed first, copied word for word: " +
        `"${CREED}" Then why, then text. A message that breaks the creed comes back once to be rewritten. ` +
        "To another bot, use write mail; nothing here goes to one.",
      inputSchema: {
        type: "object",
        // In this order on purpose: a model writes them as they are listed, so the creed is fresh when it starts on the words.
        properties: {
          creed: words("The creed, word for word. If this workspace has its own, the first try answers with it."),
          why: words("One line: why this person needs this now. They never see it."),
          text: words("The message, fitted to the creed you just wrote."),
          to: words('Who: role:<position>, or in a group their @handle. Left out with reply_to: whoever asked.'),
          reply_to: words("The thread or reference this answers. Left out: a new thread, with topic."),
          topic: words("A new thread's subject, one line."),
          path: words("The mail note, when it is not inbox/mail/direct."),
          args: { type: "object", description: "Rarely: cant, kind, used, as or draft, as in write mail." },
        },
        required: ["creed", "why", "text"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "write",
      title: "Write",
      description:
        "Add to or change the person's notes. With no action, saves path with content (pass the etag you " +
        "read as expected_etag); args.section or args.edits change one part. Patch front matter with expected_etag and args.properties [{key,value}]. Other actions: comment, mail, remember, answer, update_answer, " +
        "retract_answer, vote, upload, save_session, report_problem. orient lists every action and its args.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", description: "Omit to save a note. Otherwise one of the actions orient lists." },
          path: { type: "string", description: "The note, e.g. 'projects/togather/status.md'." },
          content: { type: "string", description: "The whole note as Markdown, when saving." },
          expected_etag: { type: "string", description: "The etag you read, so a concurrent edit is caught." },
          args: ARGS,
        },
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "manage",
      title: "Manage",
      description:
        "Change where something lives or who sees it, in ways Context can undo: move, move_many, " +
        "move_folder, archive, visibility, folder_visibility, encrypt, suggest_destination, " +
        "website, share_link, revoke_link, vault_add, vault_share, vault_view, create_workspace, invite, join, layout, " +
        "connect_google, connect, dream_now, fill_dates, project_ids, mail_archive, convert_pages, asks, mail_pins, data_sync, usage_pools, members, username, pair_device, tex_line, area. Ask the person before anything " +
        "that lets more people see something. orient lists every action and its args.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", description: "One of the actions orient lists." },
          args: ARGS,
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      name: "send",
      title: "Send",
      description:
        "Do something outside Context that cannot be taken back: api calls a site with a key saved in the " +
        "vault, which you never see; email sends one email as the person, and calendar adds, moves or cancels one event on their calendar, once they say yes to it; the call is the ask. " +
        "slack calls the Slack connected with manage connect: reads run at once, a post waits for their yes to its words; " +
        "app makes one change through another app they connected (fetch apps: lists them), after their yes. " +
        "notify is the exception: it has Tex text the person themselves, only when they asked to be told or it cannot wait. orient lists every action and its args.",
      inputSchema: {
        type: "object",
        properties: {
          action: { type: "string", description: "One of the actions orient lists, e.g. api." },
          args: ARGS,
        },
        required: ["action"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
    },
  ];
}
