/**
 * Context's own words, in the names ChatGPT is offered.
 *
 * Descriptions, refusals and a few fixed answers are written once, for every client, and name the tools those clients
 * hold. This endpoint offers each operation under its own name and leaves some out, so a sentence that names a tool
 * ChatGPT does not have is reworded here. OpenAI's review refused v1.1.1 for two such names (2026-12-16), and
 * `test/chatgptParity.test.mjs` fails on any that is left. Other clients' text is untouched.
 */

/** Whole sentences first: where the tool is not offered at all, the words around its name have to change too. */
const PHRASES = [
  ["To attach a file from a website (an invoice PDF), download it with the browse download step and pass its download: id in attach. ", ""],
  // Saving a login is not offered here (`operations.js`, manage.vault_add), so the person does it in the app.
  ["the person saves it in the shared workspace first (vault_add_link with context set to it)", "the person saves it in the shared workspace first, in the Context app"],
  ["the person saves it in the shared workspace first (vault_add_link with context set to that workspace)", "the person saves it in the shared workspace first, in the Context app"],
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
  ['"ack", with reply_to, for', '"ack" for'],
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
  "then save the row (write action rows, update { match: { id }, set: { state, link, by, at } })",
];

/** A refusal with those words in this endpoint's names; the tool it says to call again is the operation called. */
function refusalInChatgptNames(text, op, offered) {
  return REFUSAL_WORDS.reduce((out, words) => out.replaceAll(words, () => {
    const named = inChatgptNames(words);
    return op.target && !offered.has(op.target) ? swapName(named, op.target, op.name) : named;
  }), text);
}

/** Answers that are not refusals but are wholly Context's words, by the operation that gives them. */
const FIXED_ANSWERS = {
  create_form: (text) => text.replace(", or — if create_link is not in your tool list — write_note with share=collect. Without one", ". Without one"),
  list_saved_credentials: (text) => text.replace("Nothing saved here yet. vault_add_link gives the person a private link to save a login, a secret or a card.", "Nothing saved here yet."),
  list_connected_apps: (text) =>
    text
      .replace(/ \(its own API: send [\w-]+, or [\w-]+_api\)/g, "")
      .replace(/^A connected app: fetch apps:<app>[\s\S]*$/m, "An app listed here but not connected: send them the link from connect_app, never its sign-in page in a browser.")
      .replaceAll("manage connect", "connect_app"),
  orient: (text) => text.replace("`manage` action `folder_job` with `job` and `path`", "`set_folder_job` with `job` and `path`"),
};

/**
 * A call's answer in this endpoint's names. A refusal's own words end at its first blank line (a conflict may quote the
 * note after one). Any other answer can carry a note's own text, which is passed on as written, apart from the fixed
 * sentences above (`texContract/v2Names.cjs` keeps the same rule for the six tools).
 */
export function answerInChatgptNames(op, result, offered, names = offered) {
  const reword = result?.isError === true
    ? (text) => {
        const [own, ...rest] = text.split("\n\n");
        return [refusalInChatgptNames(own, op, offered), ...rest].join("\n\n");
      }
    : FIXED_ANSWERS[op.name] && ((text) => forConnection(FIXED_ANSWERS[op.name](text), names));
  if (!reword || !Array.isArray(result?.content)) return result;
  return { ...result, content: result.content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: reword(part.text) } : part)) };
}
