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
  ["write action mail, args { join }", "join_note_mail"],
  ["(manage pair_device;", "(pair_device;"],
  ["(manage area { bind_bot })", "(set_area with bind_bot)"],
  ["change them with write, or", "change them with update_note, or"],
  ["manage connect_google", "connect_google"],
  ["manage connect", "connect_app"],
  ["fetch apps:", "list_connected_apps"],
];

/** Then single names, matched whole: `google_chat` is not the end of `read_google_chat`, nor `docs/write_note.md` a tool. */
const RENAMED = {
  write_note: "create_note or update_note",
  vault_list: "list_saved_credentials",
  search_notes: "search",
};

const swapPhrases = (text, phrases) => phrases.reduce((out, [from, to]) => out.replaceAll(from, to), text);
const swapName = (text, from, to) => text.replace(new RegExp(`(?<![\\w/.@-])${from}(?![\\w/-]|\\.\\w)`, "g"), () => to);

/** A description, or a refusal's sentence, in this endpoint's names. */
export function inChatgptNames(text) {
  return Object.entries(RENAMED).reduce((out, [from, to]) => swapName(out, from, to), swapPhrases(text, PHRASES));
}

/** Answers that are not refusals but are wholly Context's words, by the operation that gives them. */
const FIXED_ANSWERS = {
  list_saved_credentials: (text) => text.replace("Nothing saved here yet. vault_add_link gives the person a private link to save a login, a secret or a card.", "Nothing saved here yet."),
  list_connected_apps: (text) =>
    text
      .replace(/ \(its own API: send [\w-]+, or [\w-]+_api\)/g, "")
      .replace(/^A connected app: fetch apps:<app>[\s\S]*$/m, "An app listed here but not connected: send them the link from connect_app, never its sign-in page in a browser.")
      .replaceAll("manage connect", "connect_app"),
  orient: (text) => text.replace("`manage` action `folder_job` with `job` and `path`", "`set_folder_job` with `job` and `path`"),
};

/**
 * A call's answer in this endpoint's names. A refusal is Context's own words up to its first blank line (a conflict may
 * quote the note after one), so that much is reworded, and the tool it says to call again is the operation that was
 * called. Any other answer can carry a note's own text, which is passed
 * on as written, apart from the fixed sentences above (`texContract/v2Names.cjs` keeps the same rule for the six tools).
 */
export function answerInChatgptNames(op, result, offered) {
  const reword = result?.isError === true
    ? (text) => {
        const [own, ...rest] = text.split("\n\n");
        const named = inChatgptNames(own);
        return [op.target && !offered.has(op.target) ? swapName(named, op.target, op.name) : named, ...rest].join("\n\n");
      }
    : FIXED_ANSWERS[op.name];
  if (!reword || !Array.isArray(result?.content)) return result;
  return { ...result, content: result.content.map((part) => (part?.type === "text" && typeof part.text === "string" ? { ...part, text: reword(part.text) } : part)) };
}
