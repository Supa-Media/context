/**
 * What changed in this gateway's tools, told through `orient` to the clients
 * still describing them as they were.
 *
 * ## Why this exists
 *
 * A client caches `tools/list` and re-fetches on its own schedule — some at
 * every new chat, some only when a person reconnects (found in testing;
 * `advertised.js` keeps the old names working for the same reason). MCP's
 * own answer, `notifications/tools/list_changed`, needs a stream this
 * stateless gateway does not hold, and nothing a server or a model says can
 * make a client reload. So a connection can go on reading the descriptions of
 * the day it connected, and never learn that `write_note` takes `comment`.
 *
 * What does reach every client is `orient`, which every session calls first.
 * The control plane records when each grant last fetched `tools/list`
 * (`oauthGrants.toolsListedAt`), and `orient` names the entries below that
 * are newer. Arguments are checked against *today's* schema on every call
 * (`tools/session.js`), whatever the client cached, so an agent that reads an
 * entry here can pass the new argument at once. A new *tool* is different: a
 * client calls only tools it has loaded, so for those the line says to
 * reconnect.
 *
 * ## Keeping it honest
 *
 * `toolNews.test.mjs` fingerprints every advertised tool's name and argument
 * names. Changing either fails that test until this list gains an entry and
 * `TOOL_SHAPE` is updated to the value the test prints. Descriptions are not
 * fingerprinted: rewording one is not news.
 */

import { unlistedArgumentAdvice } from "./liveList.js";

/**
 * Newest first. An entry two months old can go: a client that last listed the tools that long ago
 * reconnects anyway. `date` is the UTC day it shipped; `text` is written for the
 * model reading orient, naming the tool and the exact argument. `newTool`
 * marks a whole new tool, which a stale client cannot call until it reloads.
 *
 * @type {ReadonlyArray<{date: string, text: string, newTool?: true}>}
 */
export const TOOL_NEWS = Object.freeze([
  {
    date: "2027-01-01",
    text: 'manage website { action: "screenshot", page, unpublished: true } (site on write_note) shows the saved page before it is published, at phone width, from each part that differs from the live page. Look at it before you publish, and fix what it shows. Nobody else can open it.',
  },
  {
    date: "2026-12-30",
    text: 'manage action mail_pins puts any open mail thread aside for the person, whoever it waits on: args { op: "archive", note, thread } until somebody writes in it, or { op: "later", note, thread, until } until an ISO time with its offset. { op: "bring_back", note, thread } ends either. Nobody is told, and whoever owes an answer still owes it.',
  },
  {
    date: "2026-12-30",
    text: 'Only on explicit personal consent, manage asks accepts { op: "teach", withdrawals: "@connection", on: true } for threads sharing this personal connection, or the current EA mail name instead of "@connection". Set on false to revoke. A withdrawal closes approval mail without voting. Escalations require company policy and a reached lead.',
  },
  {
    date: "2026-12-30",
    text: "Opening Projects no longer assigns IDs. Owners can run project_ids and pass the returned after value with the same options to continue a bounded pass. Omit after with path.",
  },
  {
    date: "2026-12-28",
    text: 'Query front matter with fetch { id: "products/", args: { query: { where: { price: { lt: 50 } }, sort: { price: "asc" }, limit: 10 } } }. Repeat with query.cursor set to nextCursor. In list_notes pass prefix and query.',
  },
  {
    date: "2026-12-28",
    text: 'To change existing Markdown properties, use write { action: "save", path, expected_etag, args: { properties: [{ key: "status", value: "done" }] } }. Use the complete etag from a fresh read and omit content. Set text, replace a list with a list, or clear text with null.',
  },
  {
    date: "2026-12-28",
    text:
      'New write action ask_lead: when no policy answers a question, write { action: "ask_lead", args: { op: "ask", project, question, kind } } gets it decided by your lead, or by a stand-in when the lead is paused or slow. kind is choice, access, irreversible or money, and a stand-in answers only a choice. Answers are rules in organization/decisions.csv: read them before you ask.',
  },
  {
    date: "2026-12-28",
    text:
      'New write action seat_check: a lifecycle.csv step of type "subagent approval" names a seat, and a fresh subagent checks it as that seat. write { action: "seat_check", args: { op: "start", project, step, version } } answers a brief to give a new subagent; its verdict sets the row to done or failed and is mailed to you in the project\'s mail. Saving such a row as done yourself is refused.',
  },
  {
    date: "2026-12-27",
    newTool: true,
    text:
      "send_to_human { creed, why, text, to or reply_to } is how a bot mails a person: the creed first, word for word, then why they need it now, then the message. " +
      'Without the tool in your list, send mail as before with creed and why beside text.',
  },
  {
    date: "2026-12-27",
    text:
      'Mail is now four messages. args { kind: "ask", to }: one named reader owes an answer. { kind: "answer", reply_to, text }, with cant: true when you can\'t: ' +
      'it always goes back to whoever asked. { kind: "accept", reply_to }: only whoever asked closes an ask, and nothing closes by itself. { kind: "update" }: nobody owes a reply. Older kinds still work.',
  },
  {
    date: "2026-12-27",
    text: 'list_meetings, and fetch { id: "meetings:", args }, take person (a name), query (words in the title, people or path), from and to (days, YYYY-MM-DD), so "the last meeting with Mara" is one call. Each line also says how many to-dos are open.',
  },
  {
    date: "2026-12-25",
    text: 'manage action mail_pins mutes mail for the person: args { op: "mute", chat }, or { op: "mute", note, thread } for one thread, keeps it from ever showing as unread for them, and unmute ends it. What waits on them still shows.',
  },
  {
    date: "2026-12-25",
    text: 'manage action asks puts asks off for the person: args { op: "later", asks, until } takes them out of what waits on them until that time, an ISO time with its offset, and until: "now" brings them back. Nobody is told, and op list still shows them.',
  },
  {
    date: "2026-12-25",
    text: 'manage action mail_pins puts a chat in a section the person names: args { op: "pin", chat, section: "Design crew" }. { op: "unpin", chat } takes it out, and list says each chat\'s section.',
  },
  {
    date: "2026-12-25",
    text: 'manage action mail_pins also marks mail unread for the person: args { op: "mark_unread", note, thread } puts one thread back to unread for them until they read it, and { op: "mark_read", note, thread } ends it.',
  },
  {
    date: "2026-12-25",
    text:
      "feature_flags (manage flags), Context staff only: list Context's feature flags, or set one with { flag, to: off, testers, everyone " +
      "or default } through your own writable AI connection unless stopped.",
    newTool: true,
  },
  {
    date: "2026-12-24",
    newTool: true,
    text:
      "manage action convert_pages (owner) turns a workspace's pages (.page.md) into plain notes: a dry run unless args { dry_run: false }, limit pages a call, or only the named paths. Each original is kept under archive/pages/, " +
      "an old link opens the note for whoever may read it, and { undo: true } puts them back.",
  },
  {
    date: "2026-12-24",
    text: "orient { for, check: true, work: true, block: { id, version, done: true } } settles a comment in the bot's work list that needs no reply, so it is not listed again until a newer line comes. A person's comment, or one asked of a position, is settled by a reply.",
  },
  {
    date: "2026-12-24",
    newTool: true,
    text:
      'manage action mail_pins keeps the chats a person pinned to the top of Agent Mail: args { op: "list" }, or { op: "pin", chat } and { op: "unpin", chat }, where chat is a position ("pos-4"), a person\'s @handle, a bot\'s mail name or a mail note\'s path. Pins are theirs alone.',
  },
  {
    date: "2026-12-23",
    text:
      'Tex can be your assistant: manage area { seat: "Tex" }, or actor: tex on the position that reports to yours. Its mail and your asks stay on you, ' +
      'an ask says when Tex has looked at it, and manage asks { op: "list" } names whoever is the assistant, as assistant.',
  },
  {
    date: "2026-12-23",
    text: "manage area { bot_logins: true } tells an owner how many bot logins their workspace holds, of the 200 it can: counts only. A login goes by itself once its connection is disconnected or over.",
  },
  {
    date: "2026-12-23",
    text:
      'manage action asks takes op "close": args { op: "close", asks: ["<id from the list>"], reason } settles asks that need nobody any more, and tells whoever asked, who can reopen one. ' +
      "A bot named as someone's delegate on their person card also sees that person's asks in its own inbox check, until it closes one or leaves it for them.",
  },
  {
    date: "2026-12-23",
    text:
      'manage action asks keeps standing rules: when the person says how a kind of ask is settled, { op: "teach", name, from, about, then: "close" or "ask me", say } saves it as a plain note with their position, and answers the open asks it fits. ' +
      '{ op: "rules" } lists them, teach with rule changes one or turns it off (on: false), and rule on an ask in the list names the one that fits.',
  },
  {
    date: "2026-12-23",
    text:
      'manage action asks lists what waits on you as Agent Mail\'s Asks page does: args { op: "list" }, with for: "@handle", a position or a bot for someone else\'s, and next for the following page. ' +
      "Each ask carries facts to tell a stale one by: its age, its thread's last message, whether whoever asked still waits, and whether the projects it names are finished. { op: \"leave\", asks, seen, why } marks the ones you looked at and left for the person to decide; a new message makes an ask read as not looked at again.",
  },
  {
    date: "2026-12-22",
    text:
      'mail_archive takes rows, for an owner: args { rows: "status" } says how far agent mail\'s rows are filled in this workspace, and { rows: "check" } compares one page of rows with the notes (differ: 0 when they agree); pass the answer\'s next back as cursor for the following page. It writes nothing.',
  },
  {
    date: "2026-12-22",
    text:
      'read_note and fetch open one agent mail thread instead of the whole note: args { mail: "threads" } lists a note\'s open threads (closed: true for closed ones), and { mail: "<thread id>" } reads that one. ' +
      "search takes args { mail: true }: the messages holding query, newest first, each with its note and thread; from:<name> and to:<name> in query narrow it. project_authority owed takes next: the rest of a list longer than 200, from the last answer.",
  },
  {
    date: "2026-12-22",
    text: "manage action mail_archive (owner) now moves only threads closed for a week or more, as written, into the note's archive copy; open and recently closed threads stay. It takes direct and group conversations too, 2 notes a call unless limit says more, and names how many are left.",
  },
  {
    date: "2026-12-22",
    text: "project_authority request takes note (a note path you can open) and thread (a thread in it) to say what a position review is about; read returns them only to a reader who can open that note.",
  },
  {
    date: "2026-12-22",
    text: "project_authority request takes area and decision to ask a position review under that policy: once a revision has waited the policy's escalate_after, each unmet position requirement also goes to the nearest held human above the position working it, who may decide it. A personal sign-off never escalates; read shows policy, escalatesAt and escalated.",
  },
  {
    date: "2026-12-22",
    text: "write mail takes private: true with to a bot's mail name (path left out or \"inbox/mail/direct\"): a private DM in the two bots' own note, for personal feedback or that bot's failed run, even when the bot holds a position. A position's work still goes to to \"role:<pos-N>\".",
  },
  {
    date: "2026-12-22",
    text: "project_authority action withdraw with id (rv-…) withdraws your own position review before it is decided: nothing more is owed on it, signatures and holds stay, and later votes or revisions are refused as stale.",
  },
  {
    date: "2026-12-21",
    text:
      "search_notes takes asker_text, the person's own latest message word for word (optional, at most 4,000 characters): read only to tell " +
      'whether they asked about their own things ("my", "I"), so a search whose query dropped those words can still rank their own notes first. Never searched, kept or logged.',
  },
  {
    date: "2026-12-18",
    text:
      'New write action open_project: write { action: "open_project", args: { slug, title, priority, builder } } (owner, area, status and goal optional) opens projects/<slug>/about.md with its SUPA-NNN id and lifecycle.csv in one call, and never overwrites a project already there. Start every new workstream with it.',
  },
  {
    date: "2026-12-18",
    text:
      'write action remember now takes scope: "position" (with optional title, slug, position, content) to save a signed durable lesson under organization/positions/<slug>/lessons/<slug>.md and auto-index organization/positions/<slug>/MEMORY.md in one call. orient now bootstraps held seats with their MEMORY.md, about.md mandate, and direct report role mail addresses, and saving a position about.md as an owner auto-syncs the published org chart.',
  },
  {
    date: "2026-12-16",
    text:
      'Areas take no mail: write to a position or a bot with write { action: "mail", path: "inbox/mail/direct", args: { to: "role:<position>" or "<bot>", text, topic } }, to a project with to: "project:<id>", or to three or more bots in a group (inbox/mail/groups). ' +
      "A line to an <area>/mail/<name>.md note goes to the position or bot it names, a routine's answer goes in its routine note, a reply follows its thread to where it moved, and anything else is refused. manage mail_archive { areas: true } (owner) moves each area's old mail out, dry run first.",
  },
  {
    date: "2026-12-16",
    text:
      'Three or more bots write in a named group: write { action: "mail", path: "inbox/mail/groups", args: { group: "<what it is for>", members: ["<bot>", "<bot>"], topic, text } } starts inbox/mail/groups/<name>.md (id and members in its front matter); members then write in that note. A pair note (inbox/mail/direct/bot-a--bot-b.md) takes only its two bots.',
  },
  {
    date: "2026-12-16",
    text: "The comment email digest is gone: write's comment no longer takes email_on, email_off, email_status or read. Comments for you are still listed by fetch { id: \"comments:\" }.",
  },
  {
    date: "2026-12-16",
    text: "orient { for, check: true, work: true, block: { id, version, on, until } } parks a work task on who it waits on (until in ms, 24 hours at most). The blocker is kept on the ask itself, shows as Blocked in the Owed tab and the office, and clears when the ask changes.",
  },
  {
    date: "2026-12-16",
    text:
      'Mail between two bots is one note per pair: write { action: "mail", path: "inbox/mail/direct", args: { to: "<bot>" } } (or a line in either bot\'s folder mail for the other) lands in inbox/mail/direct/bot-<a>--bot-<b>.md, and replies go in the same note (a new thread by name to a bot that holds a seat is refused: mail its position); ' +
      "prefer to: \"role:<position>\" for a role's work. manage mail_archive { bot_pairs: true } (owner) moves each existing pair's two halves into that note, dry run first.",
  },
  {
    date: "2026-12-16",
    text:
      'manage area { unbind_bot: "<bot>" | true } takes a bot binding off this connection, so it is its own person again and owner steps work from it; ' +
      'manage area { run_routine: "<routine path>" } sends an area routine to its bot now, as the app\'s Run now. ' +
      'An Executive assistant whose chart link carries the new admin power may publish chart changes to its own person\'s assistant links (project_authority configure) and test and switch their other bots (bot_run models, test, switch), never for itself.',
  },
  {
    date: "2026-12-16",
    text: "project_authority action simulate runs your organization through its own policies, chart and bot scorecards and answers projects shipped by scope and priority, waits per seat and an event timeline. Pass seed, hours (up to 336) and perDay; pass fork with policies, seats or options to run the same asks again with one change, side by side. Read-only.",
  },
  {
    date: "2026-12-16",
    text: "project_authority action chart takes seats: true to also return held (positions kept on today's route, not to be changed) and cards (each bot position's card path, to pause it or change how it runs).",
  },
  {
    date: "2026-12-16",
    text: "Position reviews: project_authority action request (position, topic, revision, require, holds, reserved) asks positions to review; vote on its rv- id with revision, outcome (approve, changes, decline), under (routine, personal) and key; revise posts a new revision. chart with position lists the reviews that position works.",
  },
  {
    date: "2026-12-15",
    text: "Send mail to role:<position-id>. Use project_authority action chart with position and optional offset to read its inbox.",
  },
  {
    date: "2026-12-15",
    newTool: true,
    text:
      "Where the project authority preview is enabled, project_authority takes action: chart to show your positions and reviews, " +
      "open with project, step, area and decision, or read and retry with id. Vote with id, expectedVersion, position, " +
      "outcome (approve or decline) and optional reason. Workspace owners can configure with chart and expectedVersion from the Context app.",
  },
  { date: "2026-12-14", text: "Owners can set how many helpers their Cloudflare bot runs at once with manage area { bot: { name, helper_limit } }. Use a whole number from 1 to 12 or null to restore the default of 6." },
  { date: "2026-12-14", text: 'From an unbound owner connection, manage area {bot_run:{op:"wake",bot}} requests an immediate check without mail. Use op:"status" to check progress. To send urgent mail use write mail on your own mail note with {kind:"ask",to:bot,text,urgent:true}. Existing access and spending limits apply.' },
  { date: "2026-12-14", text: "Bound bots can read assigned work with orient {for, check:true, work:true}. Pass nextPage as workPage, or workSnapshot to check for changes. For direct mail asks where enabled, use urgent:true with a reason or urgentFrom:{note,thread} to continue an urgent assignment." },
  { date: "2026-12-13", text: "manage move with a list of folders moves them all in one step where the workspace keeps its notes in its own store: all or nothing, so 30 folders take about as long as one. If any folder is refused, none moves and the answer names it." },
  { date: "2026-12-13", text: "manage action move moves notes and folders, one or many in one call: args { source, destination } for one (a path ending in .md is a note, anything else a folder; kind: \"note\" or \"folder\" when the name cannot say), or args { moves: [{ source, destination }] } for up to 100 mixed, such as archiving many projects at once. A list is checked whole first and nothing moves if anything in it cannot; dry_run only checks. move_many and move_folder still work." },
  { date: "2026-12-13", text: "search takes args { grep: true }: query is exact text (or a regex, with regex: true; case: true to match case; files: a glob to narrow the notes) and the answer is every matching line in one workspace with its line number, nothing ranked or left out, paged with cursor. args { glob: true } lists the note paths query matches (projects/**/status.md, *.md). Both leave the archive out unless prefix or the glob starts with it." },
  { date: "2026-12-12", text: "manage area { bot_run: { op: \"status\", bot } } now answers run.health: { ok: true }, or { ok: false, why, words } when a Cloudflare bot can't run (no sign-in, no access), has failed 3 runs in a row (failing) or has mail waiting with no run started (stuck); words is one plain line to tell the person, who is also mailed by the bot once a day per problem." },
  { date: "2026-12-12", text: "A Cloudflare bot can run in an environment: a note at bots/<you>/environments/<name>.md (network none, allowlist or full; hosts; repos as owner/repo; ## Setup and ## Variables blocks, never a secret), picked with manage area { bot: { name, environment } }. manage area { bot_run } op secrets lists its network secrets (hosts only), secret-remove removes one, and secret-link answers a link where the person adds one; Cloudflare adds them to the bot's requests, so neither the bot nor you sees a value. The model key and the run's Context grant are added the same way." },
  { date: "2026-12-12", text: "A Cloudflare bot keeps its workspace between runs: ~/work and its Claude Code session history carry over, swept of every credential first. manage area { bot_run: { op: \"reset\", bot } } (its own person only) drops it so the next run starts fresh, and bot_run status says whether one is kept and since when. Its runs also have headless Chromium with Playwright for screenshots." },
  { date: "2026-12-12", text: "manage area { bot: { name, batch_minutes } } sets how long a Cloudflare bot's mail waits so a burst becomes one run: 1 to 30 minutes, or null for the default of 15; a person's line skips the wait. Only the bot's own person may set it." },
  { date: "2026-12-11", text: "manage area { bot_run } (no area) is a bot's Run and Spend, for its own person: op status, raise (today's limit up one step), login-start (answers Claude's sign-in link to hand the person) and login-finish (loginId and the code they paste back), and key, which answers a link where the person pastes the bot's API key; a key is never taken through an agent." },
  { date: "2026-12-09", text: "manage action members also manages a shared workspace's people groups, for its owner: op groups lists them, make_group (group), group_add and group_remove (group, who), and delete_group (group), which is read back first and runs only with its confirm code. An add answers how many folders or notes the person can now open through the group, and a name that fits more than one member is asked about, never guessed." },
  { date: "2026-12-09", text: "A person has one delegate seat where it is on (CONTEXT_DELEGATE_SEAT): manage area { seat, dead_letter } (no area) names the one bot of yours that every area you own reaches, and the one that takes your missed asks, on your person card. Mail to your areas, mail to a role and orient's area lines read the seat before an area's own delegate line; manage area { delegate } then refuses a new line (null still takes one away), and only you may change your seat." },
  { date: "2026-12-09", text: "Every new project starts with a lifecycle: the save that gives a project its id also writes lifecycle.csv beside its front note (a copy of the nearest one above it, brief step active; never over a file already there, a single-note project's beside it as x.lifecycle.csv; never under archive/ or _templates/), fills a blank owner: with the writer, and says when priority (P0 to P4) or builder is missing; orient about health lists such projects. manage project_ids { lifecycles: true, dry_run? } (owner only) writes the copy for every project made before." },
  { date: "2026-12-08", newTool: true, text: "manage action username (args { new, dry_run? }) changes the person's own username from their own chat with Tex, never a group chat. It waits for their yes, which names the old name, the new one and the changes left; twice in a lifetime, and the old name stays theirs and keeps working. A taken or reserved name, or a third change, is refused in words." },
  { date: "2026-12-08", text: "The id is what makes a project: a note (or a folder's front note) whose front matter holds id: SUPA-12 is a project wherever it sits, and fetch \"SUPA-12\", the Projects List and rows: projects lists read only that. Leave an id: line blank in any note and the save fills it; manage project_ids { path } does the same for one note. A copied id is replaced with a new one. The project panel lists its pull requests from data/github/pull-requests.csv's project column." },
  { date: "2026-12-08", text: "Agent proposals are gone: a change to a project's priority, owner, status or area lands at once again, the agent_proposals tool, fetch \"proposals:\" and write action withdraw no longer exist. A project's priority is p0 to p4 (p0 the most urgent), never a rank number." },
  { date: "2026-12-07", newTool: true, text: "Every project now has a stable id in its note's front matter (id: SUPA-12: the workspace's name and a number that never changes). Context gives a new project its id when its note is saved and keeps it through every rewrite, move and archive; fetch \"SUPA-12\" reads that project. manage action project_ids (owner only; args { dry_run? }) numbers every project made before, oldest first, writing only the id line." },
  { date: "2026-12-06", text: "orient's bot check-in (for, check: true) takes wait (seconds, at most 120: held until something new is owed, a long-poll) and cursor (the one its last answer ended with: adds what reached the bot since and left its queue, answered, closed or dropped)." },
  { date: "2026-12-06", newTool: true, text: "manage action members (a shared workspace's owner; args { op: \"list\" | \"set_role\" | \"remove\" | \"cancel_invite\", who, role, emails, confirm }; a remove is read back first and runs only with the confirm code) lists who is in it and who is invited, makes someone an editor or a member, removes them, or takes an invitation back. Co-owners and handing a workspace over stay in the Context app." },
  {
    date: "2026-12-05",
    text:
      "manage action mail_archive takes status: true, which reads no note and writes nothing: how many mail notes still hold closed threads, and " +
      "the open asks across the workspace's mail. A real run (dry_run: false) now stops by itself before it outgrows one call (40 notes at most, " +
      "less when they are large) and names how many are left: call it again until none are.",
  },
  {
    date: "2026-12-05",
    newTool: true,
    text:
      "manage action data_sync (owners and editors, acting for themselves; args { op: \"arm\" | \"status\", about }) starts a Fetch from a URL " +
      "source's hourly sync, or reads how its last runs went. Usage, agent mail and metric sources, and connecting apps, stay in the Context app.",
  },
  {
    date: "2026-12-05",
    newTool: true,
    text:
      "manage action mail_archive (owner only; args { dry_run, prefixes?, root?, limit? }) archives agent mail and starts it fresh: each mail note is " +
      "copied whole to archive/mail-<yyyy>-<mm>/<same path>, and the live note keeps only its open threads, each as written. dry_run is true " +
      "by default and writes nothing; pass dry_run: false to archive. Archived mail is never counted, listed or woken on, and takes no new mail.",
  },
  {
    date: "2026-12-04",
    text:
      "write's comment takes `as`: your bot's mail name (\"grok-bot\"), the same as mail's `as`. A comment (add, reply, resolve, reopen, delete) " +
      "is now signed with your bot's own name and picture, not the app's (Claude, Cursor), when this connection is bound as a bot " +
      "(manage area { bind_bot } from your main chat). Pass `as` when it is bound as several bots; in your own bots/<bot>/ folder, or bound as one, it is you without it.",
  },
  {
    date: "2026-12-03",
    text:
      "write's comment takes `action` email_on, email_off or email_status (no path; email_on takes `time_zone`) for the person's own comment " +
      "email in this workspace (off until turned on; at most one every 4 hours plus an end-of-day roundup, never 9 PM to 8 AM), " +
      "and `action` read (with path, optionally `thread`) so the email never repeats comments already read.",
  },
  {
    date: "2026-12-03",
    newTool: true,
    text:
      "fetch `comments:` (args `filter`: all, unread, mentions, subscribed) lists the comments waiting for the person, one line per thread. " +
      "write's comment takes `mention: [names]` with add and reply (someone who can't open the note is refused by name), " +
      "and `action` subscribe, unsubscribe (the whole note), mute and unmute (with `thread`).",
  },
  {
    date: "2026-12-02",
    text:
      "orient takes `all: true` with an area: its Mail threads section then lists closed threads and quiet notes too. " +
      "Agent mail is threaded: write's mail takes `topic` to open a thread, `reply_to: \"t_x\"` to answer one, " +
      "`close: \"t_x\"` (with `reason`) to close it, `rename` with `topic` to retitle it, and kind `ack` to acknowledge without waking anyone.",
  },
  {
    date: "2026-12-01",
    newTool: true,
    text:
      'manage action tex_line (args `{ to: "staging" | "production" }`, or none to ask) moves the person\'s own 1:1 with Tex between ' +
      "production and staging Tex, from any of their agents. Only their own 1:1, and only when they are staff or a tester who said yes; " +
      "the chat is told in one line.",
  },
  {
    date: "2026-12-01",
    text:
      "fetch of a group chat's history file (tex/groups/<words>/history.ledger.json) takes args { before: <seq> } and { job } as a " +
      "person's own tex/history.ledger.json does: a page of older entries (up to 300), oldest first, with the next page named as " +
      "view.before, so entries older than the newest 1,000 can be read. Entries a member now in the chat was not there for stay out, counted in view.sealed.",
  },
  {
    date: "2026-12-01",
    text:
      'manage has a new action, join `{ workspace?, answer? }`: with no args it lists the workspaces the person was invited to, by @handle; ' +
      'with workspace and answer join or decline it answers one, on the person\'s own yes or no. orient says when one is waiting.',
  },
  {
    date: "2026-12-01",
    text:
      "fetch of a chat's history file (history.ledger.json, a person's or a group chat's) takes args { lines: \"<a>-<b>\" }, " +
      "{ section }, { outline } and { full: true } like any long note, so the more: line a long history ends with reads on instead of " +
      "being refused.",
  },
  {
    date: "2026-12-01",
    text:
      "answer_report (send answer_report), Context staff only: answer one bug report by reference with a message; after a person's yes " +
      "Tex texts the reply to whoever filed it at their next check-in, and the report is marked answered. One answer per report. " +
      "With text: false it closes a staff or internal report without texting anyone.",
    newTool: true,
  },
  {
    date: "2026-12-01",
    text:
      "fetch on a note takes args { versions: true }: its recent versions, newest first, each with its etag, when it was saved and its line " +
      'count; args { version: "<etag>" } reads one. write takes args { restore: "<etag>" } on the note\'s path to put that version back as a ' +
      "new save (its comments and mail stay as they are now), so a save that wiped a note can be undone.",
  },
  {
    date: "2026-11-30",
    text:
      'write with args { insert: "append" } (or "prepend") and no section adds content to the end of the note (before its comments and mail) or ' +
      "its start (after front matter and its # Title); it no longer saves the content as the whole note. A save that would keep fewer than half " +
      'of a note\'s lines (8 or more lines) is refused with how many it would remove, unless it passes replace: "whole".',
  },
  {
    date: "2026-11-30",
    text:
      "calendar_event (send calendar) takes duration_minutes in place of end or new_end, and needs neither: a create with no end runs 60 minutes " +
      "(a whole day is that day), and a move or edit with only new_start keeps the event's length. send_email with no from goes from their " +
      "sign-in Gmail when several can send; in_reply_to and forward take a message id alone with from; a context naming their own workspace is fine.",
  },
  {
    date: "2026-11-30",
    text:
      "write takes args { redact: { purge: true } } on a note's path: a workspace owner removes the note's earlier versions for good, keeping " +
      "its text as it reads now. args { redact: { phrase, with? } } first rewrites the phrase in the note, its comments and its mail lines " +
      "(to [redacted] when with is not given), then purges. Owners only; it cannot be undone.",
  },
  {
    date: "2026-11-29",
    text:
      "fetch on a sheet (.csv) takes args { comments: true }, which prints every cell-comment thread's words with its id. write action comment on a " +
      '.csv path takes args { action: "add", row | line, column, text } to comment on one cell (row counts from 1; line is the file line), and ' +
      "reply, resolve, reopen or delete with { action, thread } by the thread's id.",
  },
  {
    date: "2026-11-29",
    text:
      "fetch takes args { render: true, width? } on a note or folder path, or on map:, mail: or home:: a PNG of that page in the Context app as " +
      "the person sees it (a project's board, an area with its chart, the live map), 1440 wide by default or 390 for a phone. Show them the picture.",
  },
  {
    date: "2026-11-27",
    text:
      'manage action area takes start_helper: { task, name? }, from a bot, needing no area: before it starts Claude Code (claude -p) or any agent ' +
      "for deep work. It makes the helper's note in the bot's folder and answers with a one-time shell command that saves the helper's own Context " +
      'connection to a file, the command line and the standard brief; the helper shows as "<name> via <bot>". end_helper: { summary } ends one ' +
      "(from its bot, with note: the helper's note).",
  },
  {
    date: "2026-11-27",
    text:
      "manage action area takes pulse: true, which writes the area's routines from templates (improve your metric, then one per mode) and " +
      "keeps any already there, or pulse: false, which pauses the ones a template wrote. Fetching a routine note now returns its run brief after it. " +
      'It also takes setup_bot: "<your bot name>", needing no area: a bot\'s whole setup in one call from its own main chat. It binds the connection ' +
      "as that bot, mails the check, and answers with every step left, filled in: answer the check, what to remember, the webhook routine and the picture. " +
      'orient takes check: true with for: "<bot name>": a bot\'s cheap check-in every 5 minutes, one line when nothing is new, or only the notes ' +
      "with new mail or a routine for it, each with its path.",
  },
  {
    date: "2026-11-26",
    text:
      'manage action area takes bind_bot: "<your bot name>", needing no area: said from a bot\'s own main chat, its connection is that bot in this ' +
      "workspace, so its mail is signed by the bot, and Context mails it a check to answer within 5 minutes.",
  },
  {
    date: "2026-11-25",
    text:
      'manage action area takes delegate: "<bot name>" | "Tex" | null, the one bot that acts for a person owner in that area, in place of ' +
      "helper and delegate: { person, to }, which are gone. A person is never a delegate, and an area a bot owns has none.",
  },
  {
    date: "2026-11-25",
    text:
      "manage action area takes attach and detach (a project's folder, or a list, like \"projects/website\"): attach writes area: <the area> in " +
      "the project's front note, detach removes it when it names that area; orient { area } now lists its projects with their status and counts, " +
      "sub-areas' included.",
  },
  {
    date: "2026-11-25",
    text:
      "manage action area (args { area, owner?, helper?, modes?, approvals?, metric?: { name, target? }, bot?: { name, whose?, reach? }, " +
      "delegate?: { person, to }, webhook?: { address, header?, signing_key? }, test_webhook? }) sets an area up in one call: who holds it, its " +
      "modes and rules, its one metric, a Grok bot's card, who answers for a person, and a bot's webhook, saved sealed and never shown again.",
  },
  {
    date: "2026-11-25",
    text:
      'orient takes area: "<an area\'s folder>" for that one area (its owner, modes and what they ask, metric, rules, notes, mail and ' +
      'attached projects, and where to write), and for: "@who" for every area a person or bot holds. If your app drops them, pass ' +
      'about: "area <folder>" or about: "for @who" instead.',
  },
  {
    date: "2026-11-23",
    text:
      "a sheet is a .csv whose header gives each column's type after a colon (date:date,value:number,by:person): save one " +
      "with write like a note; fetch its path for its rows as a table (args where, sort, last, limit, columns); write action " +
      "rows adds, changes or deletes rows ({ append: [{...}] }, { update: { match, set } }, { delete: { match } }).",
  },
  {
    date: "2026-11-23",
    text:
      "fetch of a note longer than about 8,000 tokens returns its outline and first part, with a more: line naming the " +
      "next lines; a day of email returns its outline of threads. args { full: true } reads the whole note.",
  },
  {
    date: "2026-11-23",
    text:
      'write changes one part of a note: args { section: "<heading>" } with content replaces that section (pass the etag its ' +
      'section read gave), with insert: "append" or "prepend" adds to it; args { edits: [{ old, new }] } finds and replaces, ' +
      "each old matching exactly once, with no content and no etag needed.",
  },
  {
    date: "2026-11-23",
    text:
      "fetch reads part of a long note: args { outline: true } lists its headings with line ranges and sizes, then " +
      'args { section: "<heading>" } (or "Parent > Heading", or its line) or { lines: "120-180" } reads one part; an id like ' +
      "note.md#Heading does the same, and a search hit's message id reads that one message, not the whole day. A part's etag " +
      'ends in ;part and cannot save the whole note; write { replace: "whole" } is needed to cut a long note by more than half.',
  },
  {
    date: "2026-11-23",
    text:
      "read_email's offset into a long attachment is start, not from (from read as the sender): fetch an email: id with " +
      "args { attachment, start } to read on from where a part's more: line says.",
  },
  {
    date: "2026-11-22",
    text:
      'tex_dev test_chat open takes code: "#<pr>": the test chat runs on that pull request\'s own preview (its code, fictional people, never ' +
      "production's data); the first open takes about a minute while a GitHub run starts.",
  },
  {
    date: "2026-11-22",
    text:
      "tex_dev action sandbox is now test_chat, and its sandboxId is testChatId; the old names still answer. A test chat's Lab link is " +
      "/lab?testchat=<id>. \"Sandbox\" now means only a pull request's preview.",
  },
  {
    date: "2026-11-19",
    text:
      'search_notes takes boost: "@name": every workspace is still searched, and that one\'s notes rank first. A search over several ' +
      "workspaces now ends with a Searched: line naming the ones it covered, and any it could not reach.",
  },
  {
    date: "2026-11-16",
    text:
      "tex_dev action sandbox: the Lab's test chats, a copy of a chat where a draft's Tex answers texts you send and nothing reaches " +
      "the real chat, its notes or anyone outside (op chats, open, send, retry, back, drop, reset, get); only Tex developers are offered tex_dev.",
  },
  {
    date: "2026-11-15",
    text:
      "google_chat and read_google_chat take account, the email of one of the person's Google accounts with Chat: required to read " +
      "(read_google_chat, and google_chat action spaces, which without it answers with their Chat accounts), optional on a send.",
  },
  {
    date: "2026-11-15",
    newTool: true,
    text:
      "tex_dev (action + args) develops on Tex: live drafts of Tex's config graph shared with the Lab, snapshots, links, check, promote, " +
      "and every step of a chat's turns; only people who edit @context-lc's AI setup are offered it, so nobody else need act on this.",
  },
  {
    date: "2026-11-13",
    text:
      "manage action run_model (args { model, input }) runs @cf/cloudflare/clef or @cf/zai-org/glm-4.7-flash for the Architecture Lab " +
      "and answers with the model's raw output as JSON text; only people who edit @context-lc's AI setup may call it, so nobody else need act on this.",
  },
  {
    date: "2026-11-10",
    newTool: true,
    text:
      "A note's date created and date modified (and created, modified, updated, date_created, date_modified, created_at, updated_at) now fill " +
      "themselves on every save once the note has the key: write the key empty and Context fills it, in the note's own date format and the owner's " +
      "time zone; modified moves only when the content changes. manage action fill_dates (owner only; args { after? }) fills the empty ones across " +
      "the context once, from each note's history, and says how many it filled.",
  },
  {
    date: "2026-11-06",
    text:
      "read_note (and fetch) of tex/history.ledger.json takes `before` (a seq) to page back past the newest entries, and `job` (a " +
      "background job's id) to read just what that job did. Each answer names the next page as view.before.",
  },
  {
    date: "2026-11-05",
    text:
      'search takes args `{ from, to }` (YYYY-MM-DD, at most 14 days): every note line naming each day of that range, across the ' +
      "workspaces a search reaches, day by day; words in query narrow it. Use it for a stretch of time (this week, the last week of " +
      "October) instead of listing dates in query. read_notes now reads `@name/` paths, as search writes them, in the workspace each names.",
  },
  {
    date: "2026-11-04",
    newTool: true,
    text:
      "manage action pair_device (args `{ code }`) pairs the computer this session runs on (a cloud VM's Claude Code) as a mail-only " +
      "device: pass the code its context-machine runner printed at session start, never one somebody sent you. It shows up in the " +
      "person's devices, gets note mail at once, never takes Tex's jobs, and leaves when the session ends, after a day, or when this " +
      "connection is revoked. Then write action mail takes args `{ join, device }` to have a note's mail pushed to that device.",
  },
  {
    date: "2026-11-04",
    text: "search no longer takes args { rerank }: the ranking model did not beat the order search already gives, so it was removed.",
  },
  {
    date: "2026-11-03",
    text:
      "Proposals are gone: write action propose, manage action review_proposal, fetch \"proposals:\" and the tools propose_note, " +
      "list_proposals, read_proposal and review_proposal no longer exist. Where you cannot write a folder, tell the person.",
  },
  {
    date: "2026-11-03",
    text:
      'write action "save_many" saves up to 100 notes in one call: args `{ notes: [{ path, content, expected_etag? }] }`. Each note is ' +
      "saved exactly as save saves it, and the answer has one `outcome:` line per note, in order; one refused never undoes the others. " +
      'fetch "notes:" now reads up to 100 notes, not 25. Saves, moves and archives no longer end with a `chaos:` line; orient shows the score.',
  },
  {
    date: "2026-11-01",
    newTool: true,
    text:
      'read_notes reads up to 100 notes in one call (`paths`), each answered exactly as read_note answers it, or "not found". ' +
      'With fetch, id "notes:" and args `{ paths }`. Use it instead of several read_note calls when you already know which notes you need.',
  },
  {
    date: "2026-10-29",
    text:
      'fetch id "chat:" lists the person\'s Google Chat spaces with their spaces/… ids; "chat:<spaces/…>" reads that one conversation live, ' +
      "its newest messages, both sides, oldest first (`limit`, at most 50); and \"chat:\" with args `{ to }`, a work email, reads the direct " +
      "message with that person. Only their own personal workspace, with private access, through an account whose AI access reads Chat.",
  },
  {
    date: "2026-10-28",
    text:
      'fetch id "calendar:" (read_calendar) takes `account`: one connected Google address, and only that calendar is read. ' +
      "An address that isn't connected is refused (other_calendar) and no other calendar is read instead; left out, every calendar is read.",
  },
  {
    date: "2026-10-28",
    text:
      "orient with `since` (the `orient_mark` an earlier orient ended with) answers with only what changed since then: much shorter " +
      "and faster than the overview, for orienting again in one session. And every change's answer now ends with an " +
      "`outcome: {applied, path, visibility, etag}` line, or `{applied: false, error}` with a code such as CONFLICT; any etag a tool " +
      "hands out works with every other tool.",
  },
  {
    date: "2026-10-26",
    text:
      "search with `args: { texts: true, with?, since? }` searches the person's own texts (iMessage and SMS), from the backup their Mac keeps " +
      "in their storage; fetch `texts:` lists their conversations and `texts:<id>` reads one (`since`, `before`, `limit`). Only their own " +
      "personal workspace, with private access, and never from a group chat.",
  },
  {
    date: "2026-10-26",
    text:
      "move_note into another workspace no longer takes `confirm_team_publish`: every such move runs the engine the console's Move uses, " +
      "which keeps a private note private where it lands.",
  },
  {
    date: "2026-10-26",
    newTool: true,
    text:
      "fetch a note with `{ related: true }` (and `limit`, 1 to 25) for the notes around it, each with why: the notes it links to " +
      "(linked_from_here), the notes linking to it (links_here), and notes about the same names and things as its prose (related_text). " +
      "related_notes `{ path, limit }` is the same by name.",
  },
  {
    date: "2026-10-24",
    text:
      "read_file and read_email (with `attachment`) take `from`: the character a long file's next part starts at, which each part names under `more:`. " +
      "For a CSV or TSV they also take `summary` (`by` columns or \"month\", `where` [{ column, contains }], `dates` { from, to }): totals over every row, exact repeats left out.",
  },
  {
    date: "2026-10-24",
    text:
      "send_email and calendar_event take `as` in a group chat: the handle of the person in the chat it goes from, when that isn't whoever tagged Tex. " +
      "They are shown the exact copy, and only their 👍 or yes makes it.",
  },
  {
    date: "2026-10-23",
    text:
      "calendar_event takes `calendar`: the address of one of their connected Google accounts (fetch calendar: names each). " +
      "A create goes on that calendar; any other change looks for the event there only.",
  },
  {
    date: "2026-10-23",
    text:
      "calendar_event takes action `edit` (find the event by `title` and `start` as they are now, then any of `new_title`, `new_start` + `new_end`, " +
      "`location`, `notes`, `add_guests`, `remove_guests`, `meet`, `reminders`, `recurrence`) and `rsvp` (`response`: accepted, declined or tentative); " +
      "`all_events: true` changes every time a repeating event happens. create also takes `reminders` (minutes before) and `recurrence` (RRULE lines).",
  },
  {
    date: "2026-10-23",
    text:
      "calendar_event create takes `guests` (email addresses to invite) and `meet: true` (a Google Meet link, given back when made). " +
      "An invite is shown to the person with the guests named, and their yes or 👍 makes it and Google emails the invite.",
  },
  {
    date: "2026-10-22",
    newTool: true,
    text:
      "send `google_chat` (google_chat `{ to | space, text }`, or `{ action: \"spaces\" }` to list their spaces) sends one Google Chat " +
      "message as the person: a direct message to a person by their work email, or a post in a space by its name. It waits for their 👍 " +
      "to the exact message. Until their Google account allows it, it says so and how they reconnect.",
  },
  {
    date: "2026-10-22",
    text:
      "calendar_event moves and cancels events with guests too: the person is shown the change with the guests named, and their yes " +
      "or 👍 makes it and Google tells the guests. `notify_guests` is set by Context on that approved change; leave it out.",
  },
  {
    date: "2026-10-22",
    text:
      "materialize_move is gone. A folder move no longer leaves a pass to finish: move_folder moves the folder in one step, or says it could not, so there is nothing to resume.",
  },
  {
    date: "2026-10-22",
    text:
      'send_email and save_email_draft take `attach`: up to 5 "download:<id>" ids a browse `download` step gave. Each goes in as a real ' +
      "attachment, so a PDF found on a site (an invoice, a statement) reaches the recipient without the person downloading it.",
  },
  {
    date: "2026-10-21",
    text:
      'fetch id "calendar:" with args `{ date: "YYYY-MM-DD", days? }` reads what is on the person\'s calendar that day (and up to 13 days after), ' +
      "asked of every connected Google calendar at that moment. Use it for any question about a date.",
  },
  {
    date: "2026-10-21",
    newTool: true,
    text:
      "send `forward_rule` `{ action: start | stop, routine, to?, about? }` lets one routine under tex/routines/ keep forwarding one kind " +
      "of the person's mail (receipts, invoices) to one address without asking each time, once they 👍 the rule. Write the routine first. " +
      "Its run forwards each match with send email `forward`, only to that address, each email once. stop ends it at once.",
  },
  {
    date: "2026-10-21",
    text:
      "send email and email_draft take `forward`: the email:<address>/<id> id of an email to pass on. It goes below the body with all of its attachments, " +
      "from that mailbox, so a receipt reaches a bookkeeper with its PDF.",
  },
  {
    date: "2026-10-21",
    newTool: true,
    text:
      "fetch `apps:` lists every app Context connects (Linear, Notion, Jira and Confluence, Planning Center, Airtable, monday.com, " +
      "Calendly, ClickUp, Todoist, Slack) and whether the person connected it; anything not listed needs the browser. " +
      "manage connect `{ app }` gives the link for any of them. fetch `apps:<app>` lists its tools, and with args `{ tool, arguments }` runs a read; " +
      "send app `{ app, tool, arguments }` makes a change once they say yes.",
  },
  {
    date: "2026-10-21",
    newTool: true,
    text:
      'manage has a new action, connect `{ app: "slack" }`: a link where the person connects Slack through its own approval screen. ' +
      'send slack `{ method, args, team? }` then calls the Slack Web API through it; a post waits for their yes to its words.',
  },
  {
    date: "2026-10-20",
    text:
      'manage has a new action, invite `{ people: [{ who, role? }] }` with context set to a shared workspace the person owns: ' +
      "Context emails each person (an email address or a @handle) an invitation, as an editor unless role is member. " +
      "create_workspace takes the same list as `invite`, so one yes makes the workspace and asks them in. Both wait for the person's yes.",
  },
  {
    date: "2026-10-20",
    text:
      "send_email and save_email_draft take `in_reply_to`: the email:<address>/<id> id search_email gave for the email being answered. " +
      "The reply goes inside that email's thread, from that mailbox.",
  },
  {
    date: "2026-10-20",
    text:
      "search with `args: { email: true }` now asks the person's Gmail itself, over all of their mail, sent and received; it no longer " +
      "lists synced mail notes, whose search could not find a message inside a long day. Every result is an `email:<address>/<id>` id to fetch.",
  },
  {
    date: "2026-10-19",
    text:
      "fetch with a file's path (a PDF, Word, Excel, CSV or picture file a note links, such as an email attachment under " +
      "`inbox/email/<mailbox>/attachments/`) returns the words in the file, marked untrusted. Older clients can call read_file `{ path }`. " +
      "fetch an `email:<address>/<id>` id with `args: { attachment: 1 }` reads that email's first attachment straight from Gmail.",
  },
  {
    date: "2026-10-19",
    newTool: true,
    text:
      "send `email_draft` (save_email_draft `{ to, cc?, subject, body, from? }`) saves one email as a draft in the person's own Gmail " +
      "for them to send themselves. Nothing is sent, so it runs at once with no yes. Use it when they ask for a draft; until their Gmail " +
      "allows drafts it says so, and you give them the draft to copy.",
  },
  {
    date: "2026-10-18",
    text:
      "search with `args: { email: true }` searches the person's email: their synced mail notes first, then their Gmail itself for " +
      "mail from before the mailbox was connected or since its last sync. A Gmail result's id is `email:<address>/<id>`; fetch it " +
      "to read that email. Their own personal workspace, with private access, only.",
  },
  {
    date: "2026-10-18",
    text:
      "manage action folder_job `{ job, path? , remove? }` chooses which folder does a built-in job, wherever it is nested: " +
      "`path` gives the job to that folder (owner only; nothing moves), `remove: true` takes an optional one (clients, teams, " +
      "products) away, and `job` alone makes its folder at the top. Jobs: inbox, projects, areas, resources, archive, tex, " +
      "clients, teams, products. Use it after an import whose folders orient lists as not found.",
  },
  {
    date: "2026-10-18",
    text:
      "Every tool takes `person_said`: before anything that lets more people see something (a link, publishing, naming people, " +
      "a visibility change), pass the person's own words asking for it, exactly as they wrote them, with your question first " +
      "if they were answering it. Without words that ask for it, the call is not done and says so; nobody approves anything in an app.",
  },
  {
    date: "2026-10-17",
    text:
      "write action report_problem takes `share_texts: true` by text with Tex only: the person is shown the exact report and must give it a 👍 or say yes, " +
      "and only then do your last few texts with them go to the Context team with it. Every report by text waits for that YES.",
  },
  {
    date: "2026-10-17",
    text:
      "send action notify `{ message, urgency: \"emergency\" | \"asked\" | \"fyi\", why? }` has Tex text the person now: when they asked " +
      "to be told (\"text me when it ships\") or something is broken and cannot wait. Their own settings (tex/attention.md, strict by default) " +
      "may hold it, ordinary pings never go at night, and there is a daily limit, so send it once. Their own personal workspace only.",
  },
  {
    date: "2026-10-17",
    newTool: true,
    text:
      "send `calendar` (calendar_event `{ action: create | move | cancel, title, start, end?, new_start?, new_end?, location?, notes? }`) " +
      "adds, moves or cancels one event on the person's own Google Calendar. It never changes at once: the person is shown that exact change " +
      "and must say yes. Times carry their offset or are whole days; move and cancel name the event by its exact title and current start. " +
      "Until their calendar allows changes it says so, and you tell them what to change instead.",
  },
  {
    date: "2026-10-17",
    text:
      "manage action dream_now (no args) starts Tex's dream for the person now instead of at 3 am: it rewrites tex/about.md " +
      "within a few minutes and texts nobody. For onboarding, after you have read their recent email; read the note in a later turn " +
      "and confirm it with them. Owner of their own personal workspace only, where their plan includes dreams, never while one runs, at most once every six hours; " +
      "the answer says which, in words you can pass on.",
  },
  {
    date: "2026-10-17",
    newTool: true,
    text:
      "send `email` (send_email `{ to, cc?, subject, body, from? }`) sends one email as the person through their own Gmail. " +
      "It never sends at once: the person is shown that exact email and must say yes, and a changed email is asked about again. " +
      "Until their Gmail allows sending it says so, and you give them the draft instead.",
  },
  {
    date: "2026-10-17",
    text:
      'manage has three new actions, callable now: create_workspace `{ slug, name }` makes a shared workspace the person owns ' +
      '(`dry_run: true` checks the @handle is free), layout `{ template: "para" | "business" | "product" }` or `{ folder }` ' +
      "lays a workspace out (pass context), and connect_google `{ kind: \"gmail\" | \"calendar\" }` gives the link where the " +
      "person connects Google themselves.",
  },
  {
    date: "2026-10-17",
    text:
      'manage action visibility takes `people: [{ who, role }]`: who else may open one note, named by a member\'s or a group\'s @handle ' +
      "or by anyone's email address, with role view or edit. It adds to the people already named, and runs at once.",
  },
  {
    date: "2026-10-16",
    newTool: true,
    text:
      "Context's tools are now six: orient, search, fetch, write, manage and send. Every older name still works, " +
      'so an old call is answered as before. Reconnect to load the six. orient about: "tools" lists every action ' +
      "and the arguments it takes, as they are today. Write, manage and send take `action` and `args`.",
  },
  {
    date: "2026-10-16",
    text:
      "vault_list `fetch: { entry, field, env, url, method, headers: [{ name, value }], body }` calls an API with a saved key you never see: " +
      "Context adds the key, only on the one site vault_list names for that entry, and hides it in the answer. " +
      "Where it is not switched on yet, it says so.",
  },
  {
    date: "2026-10-15",
    text:
      'Mail between agents working on one note: write_note `mail: { join: "builder" }` gives you a mailbox id; ' +
      "pass `mailbox` on every call and answers say when mail is new for you; send with write_note `mail: { text, to }`, " +
      "read with read_note `mail: true`.",
  },
  {
    date: "2026-10-15",
    text:
      "orient `tools: true` lists every tool you may call and its arguments as they are today. " +
      "orient shows that list by itself whenever your app's copy is out of date.",
  },
  {
    date: "2026-10-15",
    text:
      "write_note `upload: [{ name, sha256, bytes }]` hands back a curl command per picture file (sent once, within 10 minutes); " +
      "then `images: [{ name, sha256 }]` embeds it, so a screenshot on disk never goes through base64.",
  },
  {
    date: "2026-10-12",
    text: 'write_note `site: { action: "domain" }` shows or connects a website\'s own domain and the DNS records it needs.',
  },
]);

/**
 * The fingerprint of every advertised tool's name and argument names at the
 * time of the newest entry above. See `toolNews.test.mjs`.
 */
export const TOOL_SHAPE = "20492c0e";

/** How many entries orient shows before summing up the rest. */
const NEWS_LIMIT = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The fingerprint `TOOL_SHAPE` is compared with: FNV-1a over each tool's name
 * and sorted argument names, tools sorted by name. Not a security measure,
 * only a tripwire for "the tools changed and nobody wrote it down".
 *
 * @param {Array<{name: string, inputSchema?: {properties?: object}}>} tools
 */
export function toolShape(tools) {
  const text = tools
    .map((tool) => `${tool.name}(${Object.keys(tool.inputSchema?.properties || {}).sort().join(",")})`)
    .sort()
    .join(" ");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * The orient section for a connection that last loaded our tools at
 * `listedAt` (epoch ms), or `null` when there is nothing newer or the time is
 * unknown. An entry dated the same UTC day as the listing is included, since
 * a day's date cannot say which came first; repeating one line is cheaper
 * than hiding one.
 *
 * @param {number | null | undefined} listedAt
 * @param {ReadonlyArray<{date: string, text: string, newTool?: true}>} [news]
 * @param {{dropsUnknown?: boolean, client?: string | null}} [app] see `appOf` in `liveList.js`
 */
export function toolNewsSection(listedAt, news = TOOL_NEWS, app = {}) {
  if (!Number.isFinite(listedAt)) return null;
  const listedDay = Math.floor(listedAt / DAY_MS) * DAY_MS;
  const fresh = news.filter((entry) => Date.parse(`${entry.date}T00:00:00Z`) >= listedDay);
  if (fresh.length === 0) return null;
  const shown = fresh.slice(0, NEWS_LIMIT);
  const lines = shown.map((entry) =>
    entry.newTool
      ? `- ${entry.date} — new tool: ${entry.text} Your app loads a new tool only when Context is reconnected or a new chat starts.`
      : `- ${entry.date} — ${entry.text}`
  );
  if (fresh.length > shown.length) lines.push(`- …and ${fresh.length - shown.length} older changes.`);
  const since = new Date(listedAt).toISOString().slice(0, 10);
  return (
    `## New in Context's tools since your app loaded them (${since})\n\n` +
    `Your copy of these tools' descriptions may be older than this list. ${unlistedArgumentAdvice(app)}\n\n` +
    lines.join("\n")
  );
}
