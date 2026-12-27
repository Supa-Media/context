/**
 * How to point an AI client at this context, per client.
 *
 * The endpoint on its own is not enough to connect anything. Every client asks
 * for it in a different place, under a different name, and half of them do not
 * have a page you can link to at all — so "copy this URL" leaves a person
 * hunting through settings for the screen that will accept it. This module is
 * the missing half: for each client, one link that lands on the right screen,
 * and the exact strings that screen is going to ask for.
 *
 * ## Three kinds of link, and the difference is not cosmetic
 *
 * `install` actually installs — a documented deep link the client turns into a
 * configured server. `connector` opens the client's own add-a-connector screen
 * with the form already open; the person still pastes. `docs` is an admission:
 * this client has no URL that gets you closer than a page of instructions, so
 * that is what the button says and that is where it goes.
 *
 * A `docs` link dressed up as a `connector` one would be the worst outcome
 * here — somebody clicks "Open Notion", lands on a help article, and concludes
 * the button is broken. `ProviderLink.kind` exists so the button label and the
 * caption are derived from what the link really does rather than written twice
 * and allowed to drift.
 *
 * ## Every URL is built from the endpoint that was passed in
 *
 * Not from `MCP_ENDPOINT`. A self-hoster's console points at their own gateway
 * (see `placeholderData.ts`), and a deep link that hard-coded ours would
 * silently connect their client to our deployment. `endpoint` is a parameter on
 * every builder in this file for that reason, and there is a test asserting no
 * built link mentions a host the caller did not supply.
 *
 * Nothing here is a secret: the endpoint is the same URL for everyone and
 * carries no token. Authorization happens after the client arrives, over OAuth,
 * and the grant is what differs per person.
 */

/** What every client should be told this server is called. */
export const SERVER_NAME = "Context";

/**
 * The machine-readable spelling — the key a CLI writes into its config and the
 * `name=` on a deep link. Lower-case and hyphen-free because that is what every
 * one of these tools accepts without quoting.
 */
export const SERVER_SLUG = "context";

/**
 * The description clients that have a description field show to their model.
 *
 * Written for the model, not for the person: it is read at **source-selection
 * time**, when the client is deciding which of several connectors to consult —
 * which is upstream of every instruction the server can send, because a
 * connector that is not picked never has its instructions read. Verified live
 * on ChatGPT: with the old wording ("Search, read and write my context…") it
 * ranked Gmail and Contacts above this connector for "who is my sister?", and
 * once nudged into checking it, found the answer immediately. The sentence has
 * to claim the ground the ranking is fought on: this is the user's memory, and
 * it is the first place to look.
 */
export const SERVER_DESCRIPTION =
  "My memory. The first place to check for any question about me — my projects, my people, " +
  "my decisions, my preferences, my notes. Search it before asking me anything I may have " +
  "already written down, and write back anything I should not have to repeat.";

/**
 * The one line worth pasting somewhere permanent.
 *
 * Connecting a client only makes `orient` *available* — every one of these
 * nine still has to decide, turn by turn, whether to call it, and a tool
 * description competes with everything else in its context for that decision.
 * A client's own customization field does not compete: it is instructions the
 * client re-reads before every reply, not a tool it might skim. This is the
 * sentence for that field.
 *
 * Three things it deliberately does and one it deliberately does not:
 *
 *  - Names the server by `SERVER_NAME`, not "Context.LC" — the product name is
 *    not what shows up in a connector list, and an instruction that names a
 *    tool the client cannot find teaches the client to ignore it.
 *  - Says `orient` and `save_context` by their tool names, not by paraphrase,
 *    for the same reason a stack trace names a function instead of describing
 *    what it probably does.
 *  - Stays one line. This is meant to be read once and then obeyed silently on
 *    every turn after — a paragraph earns a skim, a line earns compliance.
 *  - Never says "workspace" — nor "brain", the word that one was called
 *    before it was retired. The field a person pastes this into has no idea
 *    which kind of context is on the other end of the endpoint, and does not
 *    need to: both answer to the same two tool names.
 */
export const CUSTOMIZATION_INSTRUCTION =
  `Always orient using the ${SERVER_NAME} MCP (call \`orient\`) before answering anything ` +
  "about me or my work, and save what you learn with `save_context` before you finish.";

// ─── Links ───────────────────────────────────────────────────────────────────

/**
 * `install` configures the server outright, `connector` opens the screen that
 * takes it, `docs` goes to instructions because nothing better exists.
 */
export type ProviderLinkKind = "install" | "connector" | "docs";

export interface ProviderLink {
  kind: ProviderLinkKind;
  /** Button label — reads as what pressing it does. */
  label: string;
  href: string;
}

/** One field the client's form (or the person's shell) is going to want. */
/** How a client is made to save its own sessions when they end. */
export interface ProviderHook {
  /** One line on what it will do, in the person's terms. */
  note: string;
  command: (endpoint: string) => string;
}

export interface ProviderField {
  id: string;
  label: string;
  value: string;
  /** The connector works without it. Rendered as "optional", never omitted. */
  optional?: boolean;
}

export interface ClientProvider {
  id: string;
  /** As the client calls itself. */
  name: string;
  /** For a button, where `name` is too long for one (UI guide 8: 1 to 3 words). */
  shortName?: string;
  /**
   * Matches the name this client registers itself under over OAuth, so a row
   * can say "connected" instead of making somebody cross-reference two lists.
   *
   * A heuristic, and treated as one: the name is chosen by the client, not by
   * us, so a miss leaves a row unticked and the grant still listed under
   * Connected clients below. Order matters — see `providerIdForClientName`.
   */
  matches: RegExp;
  /**
   * Whether the fields go into a form or into a shell.
   *
   * Independent of `ProviderLink.kind`, and the two must not be conflated:
   * Notion's link is `docs` because there is no deep link to its connector
   * screen, but what waits at the end of those instructions is still a form
   * with a Name box in it. Deriving the caption from the link kind alone told
   * those people to run a URL in their terminal.
   */
  form: "connector" | "command";
  /**
   * One line saying what is about to happen, including anything that will stop
   * it happening — a plan requirement, an admin switch, an app that cannot do
   * this at all. This is the only place those caveats are written.
   */
  note: string;
  /**
   * The session hooks, for the clients that have them.
   *
   * Absent where the client's own contract cannot be read: Cursor has hooks but
   * publishes no transcript path, and hosted ChatGPT has no hook system at all.
   * That absence is the honest part — a guessed integration that silently never
   * fires is worse than no button, because the person believes their sessions
   * are being saved and finds out months later that none of them were.
   *
   * It is also a list that was wrong once, in the safe direction and still
   * wrong: this shipped naming only Claude Code, asserted from memory, while
   * Codex and Gemini CLI both had documented hooks the whole time.
   */
  hook?: ProviderHook;
  /**
   * Where `CUSTOMIZATION_INSTRUCTION` goes to become permanent in this client,
   * one full sentence starting "Paste it into…".
   *
   * A connector grant makes `orient` reachable; it does not make a client call
   * it. Every one of these has some standing-instruction surface — a system
   * prompt setting, a file it reads before answering — and this is the one
   * fact this catalogue could not get from the client's own OAuth handshake:
   * where that surface lives. Checked against each client's own docs rather
   * than guessed, because CLAUDE.md's own lesson applies here as much as
   * anywhere — asserting a menu path from memory is exactly how the hook list
   * went stale once already (see `ProviderHook` above).
   */
  customization: { hint: string };
  link: (endpoint: string) => ProviderLink;
  fields: (endpoint: string) => readonly ProviderField[];
}

// ─── Deep links ──────────────────────────────────────────────────────────────

/**
 * Base64 for a Workers-and-Hermes world.
 *
 * `btoa` is not on every runtime this app ships to, and pulling a polyfill in
 * for one query parameter would be a dependency for eleven lines. Input is
 * UTF-8 encoded first, so a self-hoster whose endpoint contains non-ASCII gets
 * a link that works rather than a mangled one.
 */
export function base64Utf8(text: string): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes = utf8Bytes(text);
  let out = "";

  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = bytes[i + 1];
    const c = bytes[i + 2];
    const chunk = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);

    out += alphabet[(chunk >> 18) & 63];
    out += alphabet[(chunk >> 12) & 63];
    out += b === undefined ? "=" : alphabet[(chunk >> 6) & 63];
    out += c === undefined ? "=" : alphabet[chunk & 63];
  }

  return out;
}

/** UTF-8 bytes of a string, via the one encoder every runtime here has. */
function utf8Bytes(text: string): number[] {
  const escaped = encodeURIComponent(text);
  const bytes: number[] = [];

  for (let i = 0; i < escaped.length; i += 1) {
    if (escaped[i] === "%") {
      bytes.push(parseInt(escaped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(escaped.charCodeAt(i));
    }
  }

  return bytes;
}

/**
 * Cursor's documented one-click install: `name` plus the server's own config
 * object, base64'd. The config is the *value* — what would sit under the
 * server's key in `mcp.json` — not the whole `mcpServers` wrapper.
 */
export function cursorInstallHref(endpoint: string): string {
  const config = base64Utf8(JSON.stringify({ url: endpoint }));
  return `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_SLUG}&config=${encodeURIComponent(config)}`;
}

/**
 * VS Code's install redirect — the same link its one-click badges use.
 *
 * The `insiders.vscode.dev/redirect` form rather than the `vscode:` scheme on
 * purpose: it is an ordinary `https` URL, so a browser that has no handler
 * registered shows a page instead of a dead click, and it hands off to stable
 * VS Code (the host name is a redirector, not a channel selector).
 */
export function vsCodeInstallHref(endpoint: string): string {
  const config = JSON.stringify({ type: "http", url: endpoint });
  return `https://insiders.vscode.dev/redirect/mcp/install?name=${SERVER_SLUG}&config=${encodeURIComponent(config)}`;
}

// ─── Shell safety ────────────────────────────────────────────────────────────

/**
 * Quote an endpoint for a command somebody is going to paste into a shell.
 *
 * The deep links were hardened against an endpoint containing `&`; the commands
 * were not, and they are the more dangerous half. `codex mcp add context --url
 * https://host/mcp?a=1&b=2` truncates at the ampersand, backgrounds the first
 * half and runs `b=2` as an assignment — the person gets a server configured
 * with a mangled URL and no error to tell them so.
 *
 * Bare when it is safe to be bare, because `'https://mcp.context.lc/mcp'` in
 * quotes on every row is noise that teaches people to ignore the quoting on the
 * row where it matters. The unquoted set is the conservative POSIX one; the
 * escape is the standard `'\''` idiom, so even an endpoint containing a single
 * quote survives.
 */
export function shellQuote(value: string): string {
  if (/^[A-Za-z0-9_@%+=:,./-]+$/.test(value)) return value;
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

// ─── Field shapes ────────────────────────────────────────────────────────────

/** Name, optionally a description, and the URL — in the order forms ask. */
function connectorFields(endpoint: string, withDescription: boolean): ProviderField[] {
  const fields: ProviderField[] = [{ id: "name", label: "Name", value: SERVER_NAME }];

  if (withDescription) {
    fields.push({
      id: "description",
      label: "Description",
      value: SERVER_DESCRIPTION,
      optional: true,
    });
  }

  fields.push({ id: "url", label: "MCP server URL", value: endpoint });
  return fields;
}

// ─── The catalogue ───────────────────────────────────────────────────────────

/**
 * The command that installs Context into one agent, for the endpoint this pane
 * shows. `--endpoint` keeps a self-hosted gateway's own address.
 */
function installCommand(agent: string, endpoint: string): string {
  return `npx -y @supa-media/context install --agent ${agent} --endpoint ${shellQuote(endpoint)}`;
}

/*
  WHAT THESE TWO NOTES OWE A READER, AND WHY THE LAST SENTENCE IS THERE.

  This panel is the last thing somebody reads before running a command that
  mints a credential. It used to describe a `context:capture` grant — "it can
  add to your inbox and cannot read a single note" — and, for the narrower
  `--orient` variant, warned about "a credential that lives on your machine
  unattended". The installer now signs in with `context:read context:write
  context:private` (`plugins/context/src/oauth.js`, `LOGIN_SCOPE`), and the
  scopes are stated above.

  Where the resulting sign-in lives was not, and that is the half a reader
  cannot infer from a scope. Each clause is a fact about the code: `config.js`
  writes with `FILE_MODE = 0o600` and opens `"wx", 0o600` rather than writing
  then chmod-ing; a session hook works with nobody present, which is the point
  of it; and Connections is where a grant is revoked, which is the one action
  this sentence can hand the reader.
*/
const PLUGIN_NOTE =
  "Installs the context plugin: the MCP server, two skills, and two session hooks. At the start of a session the agent is told to orient before answering; when it ends, the session's user-visible messages are saved to your inbox (turn that off with: npx @supa-media/context config set capture off). Signs in once with read and write access; on the approval page you choose whether it also sees your private notes. The sign-in is kept on this computer, in a file only your user can read, and works unattended until you revoke it in Connections.";

const MCP_ONLY_NOTE =
  "Adds the MCP server and the two skills. This client has no plugin hooks, so sessions are not saved automatically; the agent saves with save_context. Signs in once with read and write access; on the approval page you choose whether it also sees your private notes. The sign-in is kept on this computer, in a file only your user can read, and works unattended until you revoke it in Connections.";

/**
 * Ordered by how many people will want each one, not alphabetically.
 *
 * Adding a client means adding a row here and nothing else: the pane renders
 * whatever this array holds.
 */
export const CLIENT_PROVIDERS: readonly ClientProvider[] = [
  {
    id: "chatgpt",
    matches: /chatgpt|openai/i,
    name: "ChatGPT",
    form: "connector",
    note: "Opens ChatGPT's Plugins page. Press Add, then Add custom MCP server. OpenAI's help page lists these only for ChatGPT Business and Enterprise/Edu, and an admin or owner may need to add it.",
    customization: {
      hint: "Paste it into Settings → Personalization → Custom instructions.",
    },
    link: () => ({
      kind: "connector",
      label: "Open ChatGPT",
      href: "https://chatgpt.com/plugins",
    }),
    fields: (endpoint) => connectorFields(endpoint, true),
  },
  {
    id: "claude",
    matches: /claude/i,
    name: "Claude",
    form: "connector",
    note: "Opens the Add custom connector dialog on claude.ai. Paste the URL, then approve the sign-in Claude sends you to.",
    customization: {
      hint: "Paste it into Settings → Account → Instructions for Claude — the same field in " +
        "Claude Desktop — or a project's own instructions.",
    },
    link: () => ({
      kind: "connector",
      label: "Open Claude",
      href: "https://claude.ai/customize/connectors?modal=add-custom-connector",
    }),
    fields: (endpoint) => connectorFields(endpoint, false),
  },
  {
    id: "claude-code",
    matches: /claude[\s._-]*code/i,
    name: "Claude Code",
    form: "command",
    note: "One command in your terminal, then /mcp inside Claude Code to sign in.",
    customization: {
      hint: "Paste it into CLAUDE.md, or ~/.claude/CLAUDE.md to apply it to every project.",
    },
    hook: {
      note: PLUGIN_NOTE,
      command: (endpoint) => installCommand("claude-code", endpoint),
    },
    link: () => ({
      kind: "docs",
      label: "Claude Code MCP docs",
      href: "https://docs.claude.com/en/docs/claude-code/mcp",
    }),
    fields: (endpoint) => [
      {
        id: "add",
        label: "Add the server",
        value: `claude mcp add --transport http ${SERVER_SLUG} ${shellQuote(endpoint)}`,
      },
      { id: "login", label: "Then sign in", value: "/mcp" },
    ],
  },
  {
    id: "codex",
    matches: /codex/i,
    name: "Codex CLI",
    form: "command",
    note: "Add it, then sign in — Codex handles the OAuth flow for HTTP servers itself.",
    customization: {
      hint: "Paste it into AGENTS.md, or ~/.codex/AGENTS.md to apply it to every project.",
    },
    hook: {
      note: PLUGIN_NOTE,
      command: (endpoint) => installCommand("codex", endpoint),
    },
    link: () => ({
      kind: "docs",
      label: "Codex MCP docs",
      href: "https://developers.openai.com/codex/mcp",
    }),
    fields: (endpoint) => [
      {
        id: "add",
        label: "Add the server",
        value: `codex mcp add ${SERVER_SLUG} --url ${shellQuote(endpoint)}`,
      },
      { id: "login", label: "Then sign in", value: `codex mcp login ${SERVER_SLUG}` },
    ],
  },
  {
    id: "cursor",
    // Cursor became Grok Build on 2026-11-30; it may register either name. Never "Grok" alone: Grok Bot is another app.
    matches: /cursor|grok[\s._-]*build/i,
    name: "Grok Build (formerly Cursor)",
    shortName: "Grok Build",
    form: "connector",
    note: "Installs it for you. Grok Build opens with the server filled in and asks you to confirm.",
    customization: {
      hint: "Paste it into User Rules under Customize → Rules, or a new .mdc file in a project's .cursor/rules/ directory.",
    },
    hook: {
      note: MCP_ONLY_NOTE,
      command: (endpoint) => installCommand("cursor", endpoint),
    },
    link: (endpoint) => ({
      kind: "install",
      label: "Add to Grok Build",
      href: cursorInstallHref(endpoint),
    }),
    fields: (endpoint) => connectorFields(endpoint, false),
  },
  {
    id: "vscode",
    matches: /vs[\s._-]*code|visual studio|copilot/i,
    name: "VS Code",
    form: "connector",
    note: "Installs it into VS Code's MCP settings for Copilot's agent mode.",
    customization: {
      hint: "Paste it into .github/copilot-instructions.md at your workspace root.",
    },
    hook: {
      note: MCP_ONLY_NOTE,
      command: (endpoint) => installCommand("vscode", endpoint),
    },
    link: (endpoint) => ({
      kind: "install",
      label: "Add to VS Code",
      href: vsCodeInstallHref(endpoint),
    }),
    fields: (endpoint) => connectorFields(endpoint, false),
  },
  {
    id: "notion",
    matches: /notion/i,
    name: "Notion",
    form: "connector",
    note: "For Notion's Custom Agents. A workspace owner has to switch on custom MCP servers first, then add this URL as an approved connection.",
    customization: {
      hint: "Paste it into Notion's own custom instructions, where a workspace has turned " +
        "them on (Settings → Notion AI).",
    },
    link: () => ({
      kind: "docs",
      label: "How to connect Notion",
      href: "https://www.notion.com/help/mcp-connections-for-custom-agents",
    }),
    fields: (endpoint) => connectorFields(endpoint, true),
  },
  {
    id: "gemini-cli",
    matches: /gemini/i,
    name: "Gemini CLI",
    form: "command",
    note: "The Gemini app has no custom connectors. Gemini CLI does — one command, and it stores the server in ~/.gemini/settings.json.",
    customization: {
      hint: "Paste it into GEMINI.md, or ~/.gemini/GEMINI.md to apply it to every project.",
    },
    hook: {
      note: PLUGIN_NOTE,
      command: (endpoint) => installCommand("gemini-cli", endpoint),
    },
    link: () => ({
      kind: "docs",
      label: "Gemini CLI MCP docs",
      href: "https://google-gemini.github.io/gemini-cli/docs/tools/mcp-server.html",
    }),
    fields: (endpoint) => [
      {
        id: "add",
        label: "Add the server",
        value: `gemini mcp add --transport http ${SERVER_SLUG} ${shellQuote(endpoint)}`,
      },
    ],
  },
];

/**
 * The caption under a provider's fields — what to actually do with them.
 *
 * A command is always run, whatever the link did. A form is where the link
 * kind matters: `install` already filled the form in, so the fields are a
 * fallback rather than an instruction.
 */
export function fieldsCaption(provider: ClientProvider, kind: ProviderLinkKind): string {
  if (provider.form === "command") return "Run these in your terminal.";
  if (kind === "install") {
    return "Nothing to paste — these are here in case you would rather add it by hand.";
  }
  if (kind === "connector") return "Paste these into the form that opens.";
  return "Paste these into the form the instructions point you at.";
}

/**
 * Which row a connected client belongs to, by the name it registered under.
 *
 * Specificity first, and that ordering is the whole correctness of this
 * function: "Claude Code" matches `/claude/` too, so a catalogue-order scan
 * would tick the Claude row for every terminal and leave Claude Code looking
 * unconnected. Anything unrecognised returns `null` and appears only in the
 * Connected clients list, which is the honest outcome — the name is the
 * client's to choose and we do not get to insist it be one of nine.
 */
const MATCH_ORDER = [
  "claude-code",
  "codex",
  "cursor",
  "vscode",
  "gemini-cli",
  "notion",
  "chatgpt",
  "claude",
] as const;

export function providerIdForClientName(name: string): string | null {
  if (typeof name !== "string" || !name.trim()) return null;
  for (const id of MATCH_ORDER) {
    const provider = CLIENT_PROVIDERS.find((candidate) => candidate.id === id);
    if (provider?.matches.test(name)) return provider.id;
  }
  return null;
}

/** How many connected clients belong to each row. */
export function connectedCountsByProvider(
  clients: readonly { name: string }[],
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const client of clients) {
    const id = providerIdForClientName(client.name);
    if (id) counts[id] = (counts[id] || 0) + 1;
  }
  return counts;
}
