"use strict";
/**
 * Every v2 action, and the existing tool that carries it out.
 *
 * A v2 call (`write`, `manage`, `send`, `search`, `fetch`) is translated into
 * one call of an existing tool before anything else happens (`translate.js`),
 * so routing, the write gate, the egress gate, argument validation and audit
 * all see exactly the call they saw before v2 and decide it the same way.
 * Nothing here decides authority: a table entry only says which tool an
 * action is, and how its arguments are spelled there.
 *
 * Adding a capability is adding a row. `orient` renders this table as the
 * live manual, and the tool's own description and schema (what the row's
 * `tool` advertises) are the reference for its arguments.
 *
 * Tools whose existence is masked from most callers (`EXISTENCE_MASKED_TOOLS`)
 * are deliberately absent: an action name is listed to everybody, so mapping
 * one would publish what the mask hides.
 */
const { actionOf } = require("./toolContract.cjs");

/** Top-level `write` fields, merged under the action's own `args`. */
function withNote(call, extra = {}) {
  const inner = call.args || {};
  const out = { ...inner, ...extra };
  // A field left blank beside args is not given: a client that fills every field it is shown sends `content: ""` next to
  // the args that carry the real content (Grok, 2026-11-25), and that blank took its place. A blank path or etag names
  // nothing; a blank content alone is still a note emptied on purpose.
  const blank = (value) => typeof value === "string" && value.trim() === "";
  for (const key of ["path", "content", "expected_etag"]) {
    const value = call[key];
    if (value === undefined) continue;
    if (blank(value) && (key !== "content" || inner.content !== undefined)) continue;
    out[key] = value;
  }
  return out;
}

/** `rows`: path and etag may ride beside the call or inside args; the rest is the change. */
function sheetRows(call) {
  const { path, expected_etag: etag, ...rows } = call.args || {};
  const out = { rows };
  const filled = (value) => (typeof value === "string" && value.trim() === "" ? undefined : value);
  const where = filled(call.path) ?? path;
  if (where !== undefined) out.path = where;
  const expected = filled(call.expected_etag) ?? etag;
  if (expected !== undefined) out.expected_etag = expected;
  return out;
}

/**
 * `mail`'s args without the fields left blank: every one of them (join, text, to, kind, device) means nothing as
 * `""`, and a client that fills every field it is shown sends `text: ""` beside `join` (Grok, 2026-11-25), which
 * read as a join and a send at once.
 */
function filledMail(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  return Object.fromEntries(Object.entries(args).filter(([, value]) => value !== null && !(typeof value === "string" && value.trim() === "")));
}

/** `{ path, <key>: args }`: the write_note sub-objects (comment, mail, site, upload). */
function nested(key) {
  return (call) => {
    const out = { [key]: (key === "mail" ? filledMail(call.args) : call.args) || {} };
    if (call.path !== undefined) out.path = call.path;
    // Mail to a project (`to: "project:SUPA-12"`) needs no path: the project's id stands in for it, and the gateway
    // writes in that project's own mail.md (`apps/mcp/src/tools/notes/mailProject.js`).
    else if (key === "mail" && typeof out.mail.to === "string") {
      const project = /^\s*project\s*:\s*(\S+)\s*$/i.exec(out.mail.to);
      if (project !== null) out.path = project[1];
      // A private DM to one bot (`to: "<bot>", private: true`) needs no path either: it goes in the two bots' pair
      // note, found from the folder they share (`apps/mcp/src/tools/notes/mailPrivate.js`, SUPA-234).
      else if (out.mail.private === true) out.path = "inbox/mail/direct";
    }
    return out;
  };
}

/**
 * `manage website`: write_note's `site`, whose path is required but names no
 * page (every site action is about the whole website). manage takes no path
 * of its own, so one given in `args` moves beside `site`, and none means the
 * website's home page.
 */
function website(call) {
  const { path, ...site } = call.args || {};
  return { path: path ?? "website/index.md", site };
}

/** The action's `args`, as the tool's own arguments. */
const plain = (call) => ({ ...(call.args || {}) });

const ACTIONS = {
  write: {
    save: { tool: "write_note", summary: "Create or replace a note (the default).", take: (call) => withNote(call) },
    save_many: {
      tool: "write_notes",
      summary: "Create or replace up to 100 notes in one call, each saved exactly as save saves it.",
      take: plain,
      // Never a listed tool: `callToolForSession` turns the call into one `write` per note (`saveMany.js`).
      // This is only the shape `orient` describes its arguments from.
      carrier: {
        name: "write_notes",
        description:
          "Save up to 100 notes in one call: args { notes: [{ path, content, expected_etag? }] }. Each note is saved exactly as " +
          "write saves one (new or replaced, with expected_etag catching a concurrent edit), and the answer has one outcome line " +
          "per note, in order. A note that is refused is reported beside the ones that saved; nothing is rolled back. " +
          "A call that runs long stops starting saves and marks the rest NOT_STARTED: send just those again. " +
          "Name each path once; to change visibility or add images, use save on that note.",
        inputSchema: {
          type: "object",
          properties: {
            notes: {
              type: "array",
              minItems: 1,
              maxItems: 100,
              items: {
                type: "object",
                properties: { path: { type: "string" }, content: { type: "string" }, expected_etag: { type: "string" } },
                required: ["path", "content"],
              },
            },
          },
          required: ["notes"],
        },
      },
    },
    comment: { tool: "write_note", summary: "Comment on words in a note, reply, resolve or delete.", take: nested("comment") },
    rows: { tool: "write_note", summary: "Add, change or delete rows of a sheet (.csv): args { append } or { update: { match, set } } or { delete: { match } }.", take: sheetRows },
    mail: { tool: "write_note", summary: "Join a note's mail or send mail to agents working on it; start a group chat of people and bots (path inbox/mail/groups, members, group: its name), or change one (its path, with group, add or remove and no text).", take: nested("mail") },
    upload: {
      tool: "write_note",
      summary: "Get upload commands for image files too big to send inline.",
      // write_note's `upload` is a list, so it travels as `args.files`.
      take: (call) => ({ ...(call.path !== undefined ? { path: call.path } : {}), upload: call.args?.files }),
    },
    remember: { tool: "remember", summary: "Save one durable fact about the person.", take: plain },
    answer: { tool: "submit_form", summary: "Answer a Markdown form.", take: (call) => withNote(call) },
    update_answer: { tool: "update_submission", summary: "Replace your answer to a form.", take: (call) => withNote(call) },
    retract_answer: { tool: "retract_submission", summary: "Delete your answer to a form.", take: (call) => withNote(call) },
    vote: { tool: "vote_form", summary: "Upvote, or take back a vote on, a form answer.", take: (call) => withNote(call) },
    save_session: { tool: "save_context", summary: "Save what mattered from this session before it ends.", take: (call) => withNote(call) },
    open_project: {
      tool: "write_note",
      summary:
        "Open a tracked project in one call: args { slug, title, priority (P0-P4), builder, owner?, area?, status? (default 'in progress'), goal? }. " +
        "Writes projects/<slug>/about.md with its SUPA-NNN id and lifecycle.csv; never overwrites a project already there.",
      take: (call) => {
        const args = call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
        const slug = typeof args.slug === "string" ? args.slug.trim().toLowerCase().replace(/^projects\//, "").replace(/\/about\.md$/, "") : "";
        // write_note's path is required; the handler names the real path from the slug and the workspace's projects folder.
        return { path: `projects/${/^[a-z0-9-]+$/.test(slug) ? slug : "new-project"}/about.md`, open_project: args };
      },
    },
    seat_check: {
      tool: "write_note",
      summary:
        "Have a fresh subagent check a project step of type 'subagent approval' as the seat its lifecycle.csv names: args { op: start, project, step, version } answers a brief for the subagent, " +
        "which calls { op: open, ticket } and { op: verdict, ticket, result (pass or fail), reasons }; the verdict sets the row and is mailed to whoever ran it.",
      take: (call) => {
        const args = call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {};
        const folder = typeof args.project === "string" ? args.project.trim().replace(/\/(about\.md|lifecycle\.csv)?$/, "") : "";
        // write_note's path is required; the handler reads the project's own sheet from `project`.
        const known = /^[A-Za-z0-9][\w ./-]*$/.test(folder) && !folder.includes("..");
        return { path: `${known ? (folder.includes("/") ? folder : `projects/${folder}`) : "projects/project"}/lifecycle.csv`, seat_check: args };
      },
    },
    ask_lead: {
      tool: "write_note",
      summary:
        "Get a question no policy answers decided by your lead, or by a stand-in when the lead is paused or slow: args { op: ask, project, question, kind (choice, access, irreversible or money), seat? }; " +
        "a stand-in calls { op: open, project, id, ticket }, and it or the lead calls { op: answer, project, id, answer, rule, reason }. Answers are kept as rules in organization/decisions.csv; a person overturns one in its overturned cell.",
      // write_note's path is required; the handler finds the sheet from `project`.
      take: (call) => ({ path: "organization/decisions.csv", ask_lead: call.args && typeof call.args === "object" && !Array.isArray(call.args) ? call.args : {} }),
    },
    report_problem: { tool: "report_problem", summary: "Tell Context's builders something in Context is broken.", take: plain },
  },
  manage: {
    project_authority: {
      tool: "project_authority",
      summary: "Read the chart, use chart with position and offset for its inbox and reviews, route project decisions, request, vote on, revise and withdraw position reviews, list what you and your team owe (owed) and claim one of yours (claim). Address position mail to role:<position-id>.",
      take: plain,
      preview: "CONTEXT_AUTHORITY_PREVIEW",
    },
    move: { tool: "move_note", summary: "Move or rename notes and folders, one or up to 100 in one call (moves: a list); also one note into another workspace.", take: plain },
    move_many: { tool: "move_notes", summary: "Move up to 100 notes at once, all or none (move takes notes and folders together).", take: plain },
    move_folder: { tool: "move_folder", summary: "Move or rename one folder and everything in it (move takes many folders in one call).", take: plain },
    archive: { tool: "archive_note", summary: "Move a note into the archive (there is no delete).", take: plain },
    visibility: { tool: "set_visibility", summary: "Make one note private or team, or name people who may open it.", take: plain },
    folder_visibility: { tool: "set_folder_visibility", summary: "Make a folder private, team or inherited.", take: plain },
    encrypt: { tool: "set_encryption", summary: "Encrypt or decrypt one note.", take: plain },
    suggest_destination: { tool: "suggest_destination", summary: "Rank which workspace a note belongs in.", take: plain },
    website: { tool: "write_note", summary: "Check, publish, screenshot or roll back the website, or set its domain.", take: website },
    share_link: { tool: "create_link", summary: "Make a link to a note or folder (owners only).", take: plain },
    revoke_link: { tool: "revoke_link", summary: "Turn a link off.", take: plain },
    vault_add: { tool: "vault_add_link", summary: "Get a link where the person saves a login, secret or card. A login fills only on its site, so never guess the site from the name: unless they gave the address, search_web the company and what it's for first (theCut the barber app is thecut.co, not thecut.com) and name the domain of the result that is that company. When they ask you to save a login, send the link at once: never ask first which email they sign in with, since they fill that in on the link.", take: plain },
    vault_share: { tool: "vault_share_link", summary: "Get a link to give a saved login to another member.", take: plain },
    vault_view: { tool: "vault_view_link", summary: "Get a link where the person sees a saved entry.", take: plain },
    create_workspace: {
      tool: "create_workspace",
      summary: "Create a shared workspace the person owns; dry_run checks the @handle is free.",
      take: plain,
    },
    invite: {
      tool: "invite_member",
      summary: "Invite people into a shared workspace the person owns; they are emailed once the person says yes.",
      take: plain,
    },
    members: {
      tool: "manage_members",
      summary: "A shared workspace's members, for its owner: op list (emails: true only when asked), set_role (who, role editor or member), remove (who; read back, then confirm after the owner's yes) or cancel_invite (who); its people groups: groups, make_group (group), group_add or group_remove (group, who; a name that fits more than one member is asked about, never guessed), delete_group (group; read back, then confirm); co-owners stay in the app.",
      take: plain,
    },
    username: {
      tool: "manage_username",
      summary: "Change the person's own username (new), from their own chat with Tex only; it waits for their yes, twice in a lifetime, and the old name stays theirs. dry_run checks it.",
      take: plain,
    },
    join: {
      tool: "join_workspace",
      summary: "List the workspaces the person was invited to, or join or decline one (workspace, answer) on their own yes or no.",
      take: plain,
    },
    layout: { tool: "apply_layout", summary: "Lay down a workspace's starting folders, or add one built-in folder.", take: plain },
    folder_job: {
      tool: "apply_layout",
      summary: "Choose which folder does a built-in job (path), make its folder, or take an optional job away (remove).",
      take: (call) => Object.fromEntries(["job", "path", "remove"].filter((key) => call.args?.[key] !== undefined).map((key) => [key, call.args[key]])),
    },
    connect_google: { tool: "connect_google", summary: "Get the link where the person connects Gmail or Calendar.", take: plain },
    connect: { tool: "connect_app", summary: "Get the link where the person connects an app fetch apps: lists, through its own approval screen.", take: plain },
    dream_now: { tool: "dream_now", summary: "Start Tex's dream now: it rewrites tex/about.md (owner only).", take: plain },
    flags: {
      tool: "feature_flags",
      summary: "Staff only: list Context's feature flags or set one (flag, to, optional why) with a direct write connection unless stopped. Only act on the person's own request.",
      take: plain,
    },
    run_model: {
      tool: "run_model",
      summary: "Run one Workers AI model for the Architecture Lab (clef or glm-4.7-flash) on a JSON input; staff only, not for Tex.",
      take: plain,
    },
    area: {
      tool: "set_area",
      summary: "Managed bot_run with harness antigravity supports create (name and bot, paused direct mail), status, login-start, login-finish (poll loginId, no codes in chat), login-cancel, models, select or test (exact model), refresh, disconnect or restore-account (accountRef, revision), pause, resume and restore-paused (revision). Use switch with testId and revision for the next run. Managed bot_run {bot, op, harness:'codex'}: status, login-start (owner enters code at returned OpenAI URL), login-finish (loginId only), models, test (model), disconnect (revision). Switch with bot, testId and revision. Test claude-code to return. An environment's own Claude or ChatGPT sign-in, used by the person's bots there that have none of their own: bot_run {bot, environment} environment-status, or with harness claude-code or codex environment-login-start, environment-login-finish (finishing again replaces) and environment-disconnect. The model providers a bot's runs try, in order: bot_run {bot} order, then order-save with backups and its revision. A bot on Tex: bot_run {bot, op: move, to: tex or runner}; op work lists its threads, and work-act {id, do: stop, restart, answer (text) or approve} acts on one. Set an area's owner, its delegate (the one bot or Tex acting for a person owner there), modes, approval rules or metric, or a bot's card or webhook; or, from a bot's own main chat, setup_bot: \"<its name>\" for its whole setup in one call (bind_bot only binds); or, from a bot, start_helper: { task } before it starts Claude Code or another agent for deep work, and end_helper to end one.",
      take: plain,
    },
    fill_dates: { tool: "fill_dates", summary: "Fill every empty date created / date modified from each note's history, once (owner only).", take: plain },
    project_ids: { tool: "project_ids", summary: "Give every project with no id: line its stable id (SUPA-12), oldest first, archive included; dry_run counts; path gives one note its id, making it a project (owner only).", take: plain },
    mail_archive: {
      tool: "mail_archive",
      summary: "Archive agent mail to archive/mail-<yyyy>-<mm>/ and keep only open threads in each live mail note (owner only; dry_run is the default).",
      take: plain,
    },
    convert_pages: {
      tool: "convert_pages",
      summary: "Turn this workspace's pages (.page.md) into plain notes, each original kept in the archive and old links still opening; dry_run is the default, undo puts them back (owner only).",
      take: plain,
    },
    asks: {
      tool: "asks",
      summary: "List the asks waiting on you, or on someone else (for), with what tells a stale one from a live one; leave the ones they must decide, close settled ones, reopen one still needed, put theirs off until a time, and teach a standing rule for a kind of ask.",
      take: plain,
    },
    mail_pins: {
      tool: "mail_pins",
      summary: "List the chats this person pinned to the top of Agent Mail, or pin or unpin one (chat: a position, a @handle, a bot or a mail note; section puts it under a heading of their own instead), or mark a thread unread.",
      take: plain,
    },
    data_sync: {
      tool: "data_sync",
      summary: "Start or restart a Fetch from a URL source's hourly sync (op arm, about: its about.md), or read its status (op status); owners and editors.",
      take: plain,
    },
    usage_pools: {
      tool: "usage_pools",
      summary: "Keep the company's AI plans and bot model ratings, suggest which plan each bot should run on, and apply or stop it (op list, set, read, remove, rate, plan, what_if, apply, clear, kill); Finance's.",
      take: plain,
    },
    pair_device: {
      tool: "pair_device",
      summary: "Approve the code this session's own computer shows, so it gets note mail at once (mail only, never jobs).",
      take: plain,
    },
    tex_line: {
      tool: "tex_line",
      summary: "Switch the person's own 1:1 with Tex to staging or production Tex ({ to }), or see where it is (no args); staff and opted-in testers only.",
      take: plain,
    },
  },
  send: {
    api: {
      tool: "vault_list",
      summary: "Call an API with a key from the vault; the key is added for you and never shown.",
      take: (call) => ({ fetch: call.args || {} }),
    },
    email: {
      tool: "send_email",
      summary: "Show one email for a yes: the call sends nothing, and only the yes of whoever it goes from sends that exact email.",
      take: plain,
    },
    email_draft: {
      tool: "save_email_draft",
      summary: "Save one email as a draft in the person's Gmail, for them to send; nothing is sent.",
      take: plain,
    },
    answer_report: {
      tool: "answer_report",
      summary: "Staff only: Tex texts your reply to whoever filed a bug report (reference, message), after a person's yes; it marks the report answered.",
      take: plain,
    },
    notify: {
      tool: "notify_me",
      summary: "Have Tex text the person now: they asked to be told, or it is an emergency. Their settings may hold it.",
      take: plain,
    },
    slack: {
      tool: "slack_api",
      summary:
        "Call one Slack Web API method through the connected Slack; a post waits for the person's yes to its words. " +
        "Find someone: users.list {match: their name or email}, which reads every active person at once. " +
        "DM someone: chat.postMessage {channel: their user id or the email they use in that Slack, text}. " +
        "Post in a channel: chat.postMessage {channel: \"#name\", text}; reply in a thread: add thread_ts (the message's ts). " +
        "Read a channel: conversations.history {channel: \"#name\"}, newest first, with names; a thread: conversations.replies {channel, ts}. " +
        "Find channels: conversations.list {match}; search: search.messages {query}; react: reactions.add {channel, timestamp, name}. " +
        "Mention someone in text as <@their user id>. If Slack says a permission is missing, ask them to reconnect Slack in Settings.",
      take: plain,
    },
    app: {
      tool: "app_change",
      summary: "Make one change through an app the person connected (app, tool, arguments), once they say yes to it.",
      take: plain,
    },
    google_chat: {
      tool: "google_chat",
      summary:
        "Send one Google Chat message as the person: to (a person's work email) for a direct message, or space (its name in Chat) " +
        "for a space, with text. They are asked for a 👍 to the exact message, so just call it. action spaces lists their spaces. " +
        "Use this, never the browser, for Google Chat; if it says to reconnect, give them the link from manage connect_google (kind gmail).",
      take: plain,
    },
    calendar: {
      tool: "calendar_event",
      summary:
        "Add, edit, move, cancel or RSVP to one event on the person's Google Calendar. Their own events change at once; one with guests " +
        "(or an RSVP) is shown to them for one 👍, so just call it. edit finds the event by its exact title and start (fetch calendar: shows both) " +
        "and changes any of new_title, new_start + new_end, location, notes, add_guests, remove_guests, meet, reminders, recurrence; " +
        "all_events: true for every time a repeating one happens. Never tell them to change an event themselves.",
      take: plain,
    },
    forward_rule: {
      tool: "forward_rule",
      summary: "Let a routine keep forwarding one kind of the person's mail to one address without asking, once they 👍 the rule; or stop it.",
      take: plain,
    },
  },
};

/** The v2 tools whose calls carry an `action`. */
const ACTION_TOOLS = new Set(Object.keys(ACTIONS));

/** The tool whose call is one line of mail to a person, the creed first (`apps/mcp/src/tools/notes/humanLine.js`). */
const HUMAN_TOOL = "send_to_human";

/** `send_to_human`'s fields as the mail line they are; `args` is what else a line of mail may carry. */
function toHuman({ args, path, ...fields }) {
  const more = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const { path: inner, ...mail } = more;
  return ACTIONS.write.mail.take({ path: path ?? inner ?? "inbox/mail/direct", args: { ...mail, ...fields } });
}

module.exports = { HUMAN_TOOL, toHuman, ACTIONS, ACTION_TOOLS, actionOf };
