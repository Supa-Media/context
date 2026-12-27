import { liveToolListSection, toolLine } from "../../tools/liveList.js";
import { toolText, toolError } from "../../tools/results.js";
import { chatgptCoverage } from "./operations.js";

/** Adapt only Context-owned guidance. Workspace note bodies are never rewritten. */
export function explicitWords(text, names = null) {
  const has = (name) => !names || names.has(name);
  return text
    .replaceAll("write with action save_session", "save_context")
    .replaceAll("write with action remember", "remember")
    .replaceAll("`about.md` with write when", "`about.md` with create_note or update_note when")
    .replaceAll("(manage visibility, share_link, website publish), and before every send", `(set_visibility, ${has("create_link") ? "create_link, " : ""}publish_website), and before any outbound message`)
    .replace(/To find every line that says something exactly[\s\S]*?the whole workspace is listed\./, "Pass prefix, a folder, to keep a search to that folder. It cannot list every exact match, so finding nothing is not proof that nothing is there.")
    .replace('On their yes, manage { action: "join", args: { workspace, answer: "join" }, person_said: their words };', 'On their yes, join_workspace { workspace, answer: "join", person_said: their words };')
    .replaceAll("when you write, so", "when you call update_note, so")
    // `send_note_mail` cannot close or leave mail, so these name where it is done, never a rewritten call (SUPA-329).
    .replace(/(?: here)? with write \{ action: "mail", path: "<note>", args: \{ close: [^{}]*\} \}/g, " in the Context app")
    // The org chart's mail lines: what `send_note_mail` takes, and what it does not.
    .replace(', adding position: "<the pos-N you write as>" when you hold several', "; when you hold several positions and the send is refused for naming none, send it in the Context app")
    .replace('args: { reply_to: "r_…", text }', 'send_note_mail { path: "<the note it names>", reply_to: "r_…", text }')
    .replace('write { action: "mail", args: { to: "project:<id>", text, topic } }, with no path, writes there', 'send_note_mail { path: "<id>", to: "project:<id>", text, topic }, with the project\'s id as path too, writes there')
    .replace("Send the ask with approval: true.", 'This connection cannot mark mail as an approval: send it with kind: "ask" and say what needs a yes.')
    .replace(/write \{ action: "(open_project|remember)", args: \{ ([^{}]*) \} \}/g, "$1 { $2 }")
    .replace(/manage \{ action: "asks", args: \{ ([^{}]*) \} \}/g, "asks { $1 }")
    .replace(/write \{ action: "comment", path: ("(?:[^"\\]|\\.)*"), args: \{ action: "reply", thread: ("(?:[^"\\]|\\.)*"), text \} \}/g,
      (_, path, thread) => `reply_to_comment { path: ${path}, thread: ${thread}, text }`)
    .replace(/fetch \{ id: ("[^"]+"), args: \{ mail: true \}(?:, mailbox: ("[^"]+"))? \}/g,
      (_, path, mailbox) => `read_note { path: ${path}, mail: true${mailbox ? `, mailbox: ${mailbox}` : ""} }`)
    .replace(/write \{ action: "mail", path: ("[^"]+"), args: \{ text, topic: ("[^"]+"), standing: true, used \} \}/g,
      (_, path, topic) => `send_note_mail { path: ${path}, text, topic: ${topic} }`)
    .replace(/write \{ action: "mail", path: ("[^"]+"), args: \{([^{}]*)\} \}/g,
      (_, path, args) => `send_note_mail { path: ${path}, ${args.trim()} }`)
    .replaceAll("as you learn it", "when the user requests keeping it");
}

/**
 * What to call next, in this endpoint's names. An answer that carries a person's words (a note, a comment, mail) takes
 * these where it is written, so nothing has to look for Context's own words among theirs afterwards.
 */
const NEXT_CALLS = {
  answerComments: "answer with reply_to_comment { path, thread, text } or resolve_comment { path, thread }",
  answerComment: (path, thread) => `reply: reply_to_comment { path: ${path}, thread: ${thread}, text } · resolve: resolve_comment { path: ${path}, thread: ${thread} }`,
  noteMail: 'read only the mail with read_note and mail: true, join with join_note_mail and join: "name"',
  cellComments: "read_sheet and comments: true",
  joinMail: "join_note_mail",
  readMail: (path, mailbox) => `read_note { path: ${path}, mail: true, mailbox: ${mailbox} }`,
  sendMail: (path, mailbox, everyone) => `send_note_mail { path: ${path}, text, to, mailbox: ${mailbox} }, to "${everyone}" or a name.`,
  mailSentWith: "send_note_mail",
  addRows: "To add rows, use change_sheet_rows { path, rows: { append: [{...}] } }.",
};

/** The page guide's sentences that send a reader to a tool this endpoint leaves out: finding pictures and drawing them. */
const PAGE_WORDS = [
  ["search_web with pictures: true for its name, or open its page in your browser;", "look one up with your own web search, if you have one, or ask the person for one;"],
  ["draw the places with `draw_visual` (template map) and keep that picture as the block's `map: map.png`, passing `images: [{ name: \"map.png\", data: \"picture:N\" }]`. Without one, each place still opens in a map app.", "each place opens in a map app from its address. To show a map picture too, pass one in the write's `images` and name it as the block's `map: map.png`."],
  [" (draw_visual template page with a scene saves them)", ""],
];

/** `tools` answers what this connection is offered: a team connection has fewer than a private one, `create_link` among them. */
export function explicitOrientation(tools) {
  const names = async () => new Set((await tools()).map((tool) => tool.name));
  return {
    next: NEXT_CALLS,
    notice: "This ChatGPT interface exposes each operation by its own name. Call orient about: \"tools\" for this connection's exact tool list. Other Context clients may use the six-tool interface; its write/manage/send spellings are not callable here.",
    async words() {
      const offered = await names();
      return (text) => explicitWords(text, offered);
    },
    async access(text) {
      const links = (await names()).has("create_link")
        ? "Use the separately exposed create_link tool to share an existing note or collect form responses."
        : "This connection cannot make a link: the person shares a note or collects form responses in the Context app.";
      return text.replace(/## Forms and links, on write_note[\s\S]*$/, () => `## Forms and links\nUse create_form to create a form, and create_note or update_note for Markdown form blocks. ${links} These operations retain the existing role, visibility and approval checks.`);
    },
    pages(text) {
      return PAGE_WORDS.reduce((out, [from, to]) => out.replace(from, () => to), text);
    },
    website(text) {
      return text.replace(/^- \*\*Saving is not publishing\.\*\*.*$/m, "- **Saving is not publishing.** Save source files with create_note or update_note. Use get_website_status, then check_website, and pass its draft to publish_website. Use screenshot_website for the published page. read_website_history reads prior versions; restore their files as a draft, check, then publish. get_website_domain reads DNS status; connect_website_domain connects a domain the user owns.");
    },
    async manual(about) {
      const offered = await tools();
      if (about === "tools") {
        const exclusions = chatgptCoverage().filter(row => row.exclusion).map(row => `- ${row.exclusion}`).join("\n");
        return toolText(`${liveToolListSection(offered)}\n\n## Explicit limitations\n${exclusions}\n- Dynamic connected-app reads are also excluded. list_connected_apps lists connections only.\n- save_context accepts a user-requested task summary, not raw conversation history.\n- Slack exposes only the fixed methods listed above.`);
      }
      const tool = offered.find(t => t.name === about);
      return tool ? toolText(`${toolLine(tool)}\n\n${tool.description}\n\nInput schema:\n${JSON.stringify(tool.inputSchema)}`) : null;
    },
    // The guide says how to hand over a webhook's secret, which this endpoint never takes.
    botSetup() { return toolText("Setting up a bot's webhook or sign-in is done by the person in the Context app: open Bots, then the bot. Never ask for a password, key, token or sign-in code in this chat."); },
    unknown(about) { return toolError(`No exposed operation named ${about}. Use orient about: "tools" for this endpoint's reviewed operations.`); },
  };
}
