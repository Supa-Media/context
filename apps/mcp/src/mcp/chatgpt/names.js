/**
 * Context's own words, in the names ChatGPT is offered.
 *
 * Descriptions, refusals and a few fixed answers are written once, for every client, and name the tools those clients
 * hold. This endpoint offers each operation under its own name and leaves some out, so a sentence that names a tool
 * ChatGPT does not have is reworded here. OpenAI's review refused v1.1.1 for two such names (2026-12-16), and
 * `test/chatgptParity.test.mjs` fails on any that is left. Other clients' text is untouched.
 */

const SITE_STATUS = "a site status returned";
const SITE_CHECK = "run a site check";

const READ_WHOLE = "Read the whole note, change it there, and save all of it.";
const KEEP_MOST = "Save the whole note with your change in it, keeping the rest. A save here cannot take out more than half of a note: the person does that in the Context app.";

/** Whole sentences first: where the tool is not offered at all, the words around its name have to change too. */
const PHRASES = [
  ["To attach a file from a website (an invoice PDF), download it with the browse download step and pass its download: id in attach. ", ""],
  // Saving a login is not offered here (`operations.js`, manage.vault_add), so the person does it in the app.
  ["the person saves it in the shared workspace first (vault_add_link with context set to it)", "the person saves it in the shared workspace first, in the Context app"],
  ["the person saves it in the shared workspace first (vault_add_link with context set to that workspace)", "the person saves it in the shared workspace first, in the Context app"],
  // `create_note` takes no etag, so a read's etag goes back to `update_note` alone.
  ["pass that etag back to write_note", "pass that etag back to update_note"],
  [" and its description carries the grammar", ""],
  ["app_read with no app lists the apps", "list_connected_apps lists the apps"],
  ["google_chat action spaces", "list_google_chat_spaces"],
  ["id from action spaces", "id from list_google_chat_spaces"],
  ["with action spaces", "with list_google_chat_spaces"],
  ["Call action spaces", "Call list_google_chat_spaces"],
  [" Use one of the methods slack_api lists.", ""],
  ["write action mail, args { join }", "join_note_mail"],
  // Pairing a computer is not offered here: it takes a code that lets a device in.
  ["Pair this computer with manage pair_device first", "Leave device out"],
  ["when it is paired (manage pair_device; ", "when it is paired ("],
  ["(manage area { bind_bot })", "(set_area with bind_bot)"],
  // `set_area` here takes no webhook or bot_run (`operations.js`).
  ["metric, bot, webhook, test_webhook,", "metric, bot, test_webhook,"],
  ["name the bot (webhook.bot, or bot.name)", "name the bot in test_webhook"],
  ["manage area {", "set_area {"],
  ['manage project_authority { action: "chart" }', "read_organization"],
  ["(manage project_authority, action chart, lists yours)", "(read_organization lists yours)"],
  ["in the chart (manage project_authority)", "in the chart"],
  ["change them with write, or", "change them with update_note, or"],
  ["save it with write —", "save it with update_note —"],
  ["copy it with write instead", "copy it with create_note instead"],
  ["in the note with write instead", "in the note with update_note instead"],
  ["front matter with write,", "front matter with update_note,"],
  ["with write save,", "with update_note,"],
  ["change it with write on", "change it with update_note on"],
  ["manage connect_google", "connect_google"],
  ["manage connect", "connect_app"],
  ["fetch apps:", "list_connected_apps"],
  // The tool is offered, but not with the arguments the six-tool interface gives it.
  ['with fetch <note> { mail: "<t_ id>" }', 'with read_note, its path and mail: "<t_ id>"'],
  ["with an email search (search with args { email: true })", "with search_email"],
  // `send_note_mail` takes no reply_to and no group.
  // An "ack" answers a thread, and a thread cannot be named without reply_to.
  ['; "ack", with reply_to, for "noted", "thanks" or a status ping: it wakes nobody and changes no thread; an ack in an ask you owe (or by its r_ reference) marks you working on it for two hours, without answering it.', "."],
  [', path left out: the project\'s own mail.md', ', with the same id as path (e.g. "SUPA-12"): the project\'s own mail.md'],
  ["leave path out, or pass that one", "pass that path"],
  [" leave: the one name to leave as.", ""],
  // Nor do `create_note` and `update_note` save part of a note: no section, comment, edits, insert or replace.
  ["save that part back with write_note's section or edits, never as the whole note", "it is no good for saving, so read the whole note before you change it"],
  ["The whole note, or with section the section's new text. Required unless comment or edits is passed instead.", "The whole note."],
  ["Save that part with section (the heading you read) or edits ([{ old, new }]), or read the whole note (without outline, section or lines) and save from that.", READ_WHOLE],
  ['To add to the note, pass insert: "append" (or "prepend"), with section to add under one heading. To change part of it, save that part with section (the heading you read) or edits ([{ old, new }]). If you really mean to replace the whole note, call it again with replace: "whole".', KEEP_MOST],
  ["pass the matching visibility argument", "change that line to match, or leave it out"],
  ["write again without expected_etag to recreate it", "make it again with create_note"],
  ["Etag from read_note; omit only when creating a new note.", "The etag read_note gave."],
  ["Change a sheet's rows instead of rewriting it; pass this without content, with path a .csv.", "The rows to change, with path a .csv."],
  ["Pass with the note's path and no content, then write the note", "Pass with the note's path, then save the note"],
  // Each comment tool does one thing, and none mutes a thread or places a comment on a cell.
  ["reply, resolve, reopen, delete, mute, unmute (and optionally read): the thread id", "The thread's id"],
  ["a sheet's comment names its cell: pass row and column", "a sheet's comment names its cell, which this connection cannot do: the person adds it in the Context app"],
  ["fetch the sheet with args { comments: true }, which", "read the sheet with read_sheet and comments: true, which"],
  ['Add topic: "<what this is about>", or answer a thread with reply_to: "<thread id>", then send again', "This connection cannot give one: the person writes this in Agent Mail in the Context app"],
  [' line answers a thread: pass reply_to: "<thread id>", then send again', ' line answers a thread, which this connection cannot name: send it as a "note" instead'],
  // `fetch` has no date, so `calendar:` alone is refused.
  ["Fetch calendar: for that day, then", "Read that day with read_calendar, then"],
  [" (fetch calendar: names each)", ""],
  ["(fetch calendar:)", "(read_calendar)"],
  [" Leave it out to see the connected one.", ""],
  // Each website operation is its own tool here: no `action`, and `status` and `check` are tools.
  [SITE_STATUS, "get_website_status returned"],
  ["call status first", "call get_website_status first"],
  [SITE_CHECK, "run check_website"],
  ["a site check lists it", "check_website lists it"],
  ['page goes with action "screenshot" and is', "page is"],
  ['sizes goes with action "screenshot" and lists', "sizes lists"],
  ['hostname goes with action "domain" and is', "hostname is"],
  // Nor do the other tools' answers send anyone back to `fetch`, which takes an id and nothing else.
  ["fetch this id again with args { attachment: <its number> }", "call read_email with this id and attachment: its number"],
  ["fetch chat: lists their spaces", "list_google_chat_spaces lists their spaces"],
  ["answer or fetch chat:)", "answer or list_google_chat_spaces)"],
  ['fetch the note\'s path with args { image: "<name>" }', "call read_image with the note's path as note and the picture's name as image"],
  ['Check with site: { action: "history" } before', "Check with read_website_history before"],
  ['Check with manage { action: "website", args: { action: "history" } } before', "Check with read_website_history before"],
  ["Check it again with site status before", "Check it again with check_website before"],
  [" Three or more bots: a group (see group).", ""],
  ["with an upload link (see upload)", "with an upload link (see prepare_image_upload)"],
  ["(write action rows, update { match: { id }, set: { state, link, by, at } })", "(change_sheet_rows with rows: { update: { match: { id }, set: { state, link, by, at } } })"],
];

/** Then single names, matched whole: `google_chat` is not the end of `read_google_chat`, nor `docs/write_note.md` a tool. */
const RENAMED = {
  write_note: "create_note or update_note",
  vault_list: "list_saved_credentials",
  search_notes: "search",
};

const swapPhrases = (text, phrases) => phrases.reduce((out, [from, to]) => out.replaceAll(from, to), text);
const swapName = (text, from, to) => text.replace(new RegExp(`(?<![\\w/.@-])${from}(?![\\w/-]|\\.\\w)`, "g"), () => to);

/** Where a connection is not offered a tool its other tools' words send it to: a team connection has no email search or links. */
const WITHOUT = {
  search_email: [
    ["first find the email being answered with search_email, then pass its whole email:<address>/<id> id as in_reply_to", "pass the whole email:<address>/<id> id of the email being answered as in_reply_to, which this connection cannot look up"],
    [" Search for it first; don't ask the person for it.", ""],
  ],
  create_link: [["publish it: create_link with mode=collect on this note. Without one", "the person makes a link to it in the Context app. Without one"]],
};

/** `text` for a connection offered only `names`. */
export function forConnection(text, names) {
  return Object.entries(WITHOUT).reduce((out, [name, phrases]) => (names.has(name) ? out : swapPhrases(out, phrases)), text);
}

/** Words that are wholly Context's (a description, or one of `REFUSAL_WORDS`) in this endpoint's names. */
export function inChatgptNames(text) {
  return Object.entries(RENAMED).reduce((out, [from, to]) => swapName(out, from, to), swapPhrases(text, PHRASES));
}

/**
 * What Context's refusals say that names a tool, as their sources say it. A refusal also carries paths, titles and
 * names that are the person's ("so use 1-projects/manage connections.md instead"), and ChatGPT acts on them, so only
 * these words are reworded and everything around them stays as written. The parity test fails when one of them is no
 * longer in the source; a refusal that names another tool needs its words added here.
 */
export const REFUSAL_WORDS = [
  // Asked again after the person's yes, and whose account it is.
  ...["calendar_event", "google_chat", "forward_rule"].map((tool) => `Once they have, call ${tool} again with exactly the same arguments`),
  "calendar_event changes only the person's own calendar",
  "google_chat sends only as the person",
  "forward_rule forwards only the person's own mail",
  "until a calendar_event call has succeeded",
  "Call calendar_event again and the person is asked first",
  "only by calling calendar_event;",
  // Connecting Google, Slack and other apps.
  "Send them the link from manage connect_google (kind ",
  "send the link from manage connect_google (kind ",
  "Get the link from manage connect_google (kind ",
  "Get the link from manage connect_google with kind ai",
  "manage connect_google with kind calendar gives the link",
  "They can connect one with manage connect_google.",
  "They need to reconnect it with manage connect_google.",
  "they reconnect it with manage connect_google.",
  "Give them the link from manage connect (app ",
  "a new link from manage connect (app ",
  "app is an app id from fetch apps:, e.g. ",
  "Call fetch apps: to list them.",
  "isn't an app Context connects. fetch apps: lists the ones it does",
  " Use one of the methods slack_api lists.",
  "spaces/… id from action spaces)",
  "Call action spaces to list them.",
  "List their spaces with action spaces and use the exact name.",
  "List them with action spaces and pass the right one's",
  // The vault.
  "the person saves it in the shared workspace first (vault_add_link with context set to that workspace)",
  "must be a login id from vault_list. List the vault and pass one.",
  "must be an id from vault_list. List the vault and pass one.",
  "There is no such login in vault_list. List the vault with vault_list and pass a login id from it.",
  "There is no such entry in vault_list. List the vault with vault_list and pass an id from it.",
  "There is no such entry in vault_list.",
  // Notes, their mail, and the bots that write it.
  "add the block to its content, and save it with write — or write the form to a path of its own.",
  "leave a line in the note with write instead",
  "or copy it with write instead.",
  "Fix that note's front matter with write, then try again.",
  "Fix its front matter with write, then try again",
  "fix the sheet with write save, then change rows again",
  "Read it, and change it with write on that path.",
  "comment first, then write_note again for that",
  "send the mail first, then write_note again for that",
  "Pair this computer with manage pair_device first",
  "bind this connection with manage area { bind_bot }",
  "bind this connection as one with manage area { bind_bot }",
  "bind this bot first with manage area { bind_bot }",
  'un manage area { bind_bot: "<your name>" } from your main chat',
  'un manage area { setup_bot: "<your name>" } from ',
  "Make it first with manage area { bot: { name: ",
  "or make a bot with manage area { bot: { name } }",
  "Set yours with manage area { seat: ",
  "Say who acts for you in an area with manage area { area, delegate } for now.",
  'Check the org chart (manage project_authority { action: "chart" })',
  'a position you can see here; manage project_authority { action: "chart" } lists them',
  "for a position the chart gives you (manage project_authority, action chart, lists yours)",
  "Change who holds it in the chart (manage project_authority), or pass seat: null",
  "pass owner, delegate, modes, approvals, metric, bot, webhook, test_webhook, bind_bot",
  "invalid: name the bot (webhook.bot, or bot.name)",
  // Saving part of a note, and what `update_note` cannot do.
  "Save that part with section (the heading you read) or edits ([{ old, new }]), or read the whole note (without outline, section or lines) and save from that.",
  'To add to the note, pass insert: "append" (or "prepend"), with section to add under one heading. To change part of it, save that part with section (the heading you read) or edits ([{ old, new }]). If you really mean to replace the whole note, call it again with replace: "whole".',
  "Frontmatter is not access control; pass the matching visibility argument.",
  "write again without expected_etag to recreate it",
  // Mail, a sheet's comments, the calendar and the website.
  "leave path out, or pass that one",
  'Add topic: "<what this is about>", or answer a thread with reply_to: "<thread id>", then send again',
  ' line answers a thread: pass reply_to: "<thread id>", then send again',
  "a sheet's comment names its cell: pass row and column",
  "fetch the sheet with args { comments: true }, which lists each thread's id",
  "read their calendar for that day first (fetch calendar:)",
  "Fetch calendar: for that day, then",
  'Check with site: { action: "history" } before publishing again.',
  'Check with manage { action: "website", args: { action: "history" } } before publishing again.',
  "Check it again with site status before publishing",
  SITE_STATUS,
  "call status first",
  SITE_CHECK,
  'page goes with action "screenshot" and is',
  'sizes goes with action "screenshot" and lists',
  'hostname goes with action "domain" and is',
  // What the other reads say about where to look next.
  "fetch chat: lists their spaces",
  "answer or fetch chat:)",
  'fetch the note\'s path with args { image: "<name>" }',
  "then save the row (write action rows, update { match: { id }, set: { state, link, by, at } })",
];

/**
 * Refusals Context words for one tool with actions, where each operation here needs its own sentence: by operation,
 * the words as their source says them and what this one says instead.
 */
const INSPECT_WORDS = 'inspect goes with action "check" and names a note under website/, e.g. "website/layout.html.md", or with "history" and a revision, naming one page of that version; drop inspect otherwise';
const REVISION_WORDS = 'revision goes with action "history" and is a revision number a history listed, e.g. 12; call history first to list them';
export const OPERATION_WORDS = {
  check_website: [[INSPECT_WORDS, 'inspect names a note under website/, e.g. "website/layout.html.md"; pass one like that, or leave inspect out']],
  read_website_history: [
    [INSPECT_WORDS, "inspect names one page of a version and needs revision: pass both, or leave inspect out"],
    [REVISION_WORDS, "revision is a revision number read_website_history lists, e.g. 12; call it without revision first to list them"],
  ],
};

/** The next call an answer that worked gives, in the sentence Context wrote it in. */
export const ANSWER_WORDS = [
  ['manage { action: "website", args: { action: "publish" } }', "check_website, then publish_website with the draft it gives"],
  ['manage { action: "website", args: { action: "history", revision: N } }', "read_website_history { revision: N }"],
  ['manage { action: "website", args: { action: "screenshot", page: "/" } }', 'screenshot_website { page: "/" }'],
  ['with site: { action: "domain", hostname }', "with connect_website_domain"],
  ['manage { action: "layout", args: { template: "business" }, context:', 'apply_layout { template: "business", context:'],
  ['manage { action: "invite", args: { people: [{ who, role }] }, context:', "invite_member { people: [{ who, role }], context:"],
  ['manage { action: "join", args: { workspace, answer: "join" }, person_said: their words }', 'join_workspace { workspace, answer: "join", person_said: their words }'],
];
/** Only on Context's own lines: a page read back with `inspect`, or a workspace's name, is a person's. */
const nextCalls = (text) => text.replace(/^(?:to publish: |to see |no domain is connected|website: |storage: |To ask people in, |Offer each: ).*$/gm, (line) => swapPhrases(line, ANSWER_WORDS));

/** A refusal with those words in this endpoint's names; the tool it says to call again is the operation called. */
function refusalInChatgptNames(text, op, offered) {
  // "mail.used is required": the nested call's own field, which here is the operation's.
  const own = op.nested && op.fields ? text.replace(new RegExp(`^${op.nested}\\.(?=(?:${op.fields.join("|")}) )`), "") : text;
  const forOperation = (OPERATION_WORDS[op.name] ?? []).reduce((out, [from, to]) => out.replaceAll(from, () => to), own);
  return REFUSAL_WORDS.reduce((out, words) => out.replaceAll(words, () => {
    const named = inChatgptNames(words);
    return op.target && !offered.has(op.target) ? swapName(named, op.target, op.name) : named;
  }), forOperation);
}

/** An empty vault's offer, and an entry's "usable through fetch": `vault_api`, which is not offered here. */
const savedCredentials = (text) =>
  text
    .replace("Nothing saved here yet. vault_add_link gives the person a private link to save a login, a secret or a card.", "Nothing saved here yet.")
    .replace(/^(- .*), usable through fetch on ([^\s),]+)\)/gm, "$1, its key is only for $2)");

/** How an email's own answers say to read an attachment: Context's last line, and where a long one reads on. */
const emailAnswer = (text) =>
  text
    .replace(/(^Attachments: .*)To read one, fetch this id again with args \{ attachment: <its number> \}\./m, "$1To read one, call read_email with this id and attachment: its number.")
    .replace(/fetch id "(email:[^"\n]+)" with args \{ attachment: (\d+), start: (\d+) \}/g, 'read_email { id: "$1", attachment: $2, start: $3 }');

/** Where a long note reads on, above its text: `fetch` takes none of these, `read_note` does. */
function longNote(text) {
  const end = text.indexOf("\n\n");
  const head = end === -1 ? text : text.slice(0, end);
  let rest = end === -1 ? "" : text.slice(end);
  if (/^part: outline of /m.test(head)) rest = rest.replace(/^Read one: section: (?=.*full: true for all of it\.$)/m, "Read one with read_note: section: ");
  return `${head.replace(/^more: lines: /m, "more: read_note with this path and lines: ")}${rest}`;
}

/**
 * What `fetch` answered, in this endpoint's names. It is the one operation whose id picks the read, so it takes each
 * such answer's sentences. Only Context's own lines change; a note's text is passed on as written.
 */
export function fetchedInChatgptNames(id, text) {
  if (id === "vault:") return savedCredentials(text);
  if (id.startsWith("email:")) return emailAnswer(text);
  return /^(?:etag|path): /.test(text) ? longNote(text) : text;
}

/** Answers that are not refusals but are wholly Context's words, by the operation that gives them. */
const FIXED_ANSWERS = {
  create_form: (text) => text.replace(", or — if create_link is not in your tool list — write_note with share=collect. Without one", ". Without one"),
  list_saved_credentials: savedCredentials,
  read_email: emailAnswer,
  // Only the first line, Context's own: the version's files follow it as written.
  read_website_history: (text) => nextCalls(text).replace(/^(revision [^\n]*, as it was published\. )To roll back, write each file below with write /, "$1To roll back, save each file below with update_note, or create_note where it is gone "),
  list_connected_apps: (text) =>
    text
      .replace(/ \(its own API: send [\w-]+, or [\w-]+_api\)/g, "")
      .replace(/^A connected app: fetch apps:<app>[\s\S]*$/m, "An app listed here but not connected: send them the link from connect_app, never its sign-in page in a browser.")
      .replaceAll("manage connect", "connect_app"),
  ...Object.fromEntries(["create_note", "update_note", "create_workspace", "join_workspace", "get_website_status", "check_website", "publish_website", "screenshot_website", "get_website_domain", "connect_website_domain"].map((name) => [name, nextCalls])),
  // Each note's own refusal, cut to one line of JSON (`v2/saveMany.js`).
  save_notes: (text) =>
    text
      .replace(/(?<="message":"refused: (?:[^"\\]|\\.)*)Save that part with section(?:[^"\\]|\\.)*/g, READ_WHOLE)
      .replace(/(?<="message":"refused: (?:[^"\\]|\\.)*)To add to the note, pass insert(?:[^"\\]|\\.)*/g, KEEP_MOST)
      .replaceAll("pass the matching visibility argument", "change that line to match, or leave it out"),
  // A note's versions, and only that answer: a note's own text may say the same words.
  read_note: (text) => (/^path: .*\nversions: \d+, newest first\n/.test(text) ? text.replace(/; put one back with write_note \{ path, restore: "<etag>" \}\./, "; put one back by saving its text with update_note.") : text),
  orient: (text) => text.replaceAll("`manage` action `folder_job` with `job` and `path`", "`set_folder_job` with `job` and `path`"),
};

/**
 * A call's answer in this endpoint's names. A refusal's own words end at its first blank line (a conflict may quote the
 * note after one). Any other answer can carry a note's own text, which is passed on as written, apart from the fixed
 * sentences above (`texContract/v2Names.cjs` keeps the same rule for the six tools).
 */
export function answerInChatgptNames(op, result, offered, names = offered) {
  const reword = result?.isError === true
    ? (text) => {
        if (op.name === "save_notes") return FIXED_ANSWERS.save_notes(text);
        const [own, ...rest] = text.split("\n\n");
        return [refusalInChatgptNames(own, op, offered), ...rest].join("\n\n");
      }
    : FIXED_ANSWERS[op.name] && ((text) => forConnection(FIXED_ANSWERS[op.name](text), names));
  if (!reword || !Array.isArray(result?.content)) return result;
  return { ...result, content: result.content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: reword(part.text) } : part)) };
}
