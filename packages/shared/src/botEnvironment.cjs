"use strict";

/**
 * A bot runner environment (`projects/bot-runner/environments-brief.md`, SUPA-208; approved by Dev and Seyi
 * 2026-12-12): what a Cloudflare run's container may reach, which repositories it gets, the setup script that runs
 * before the bot, and plain variables. One note per environment, at `bots/<owner>/environments/<name>.md`, picked by a
 * bot card's `environment: <name>` line, or `environment: <owner>/<name>` for one another person of the workspace keeps.
 *
 * ```
 * ---
 * network: allowlist        # none | allowlist (the default) | full
 * hosts: [registry.npmjs.org, "*.pypi.org"]
 * repos: [acme/site]
 * accounts: [claude-code/account-1=team]   # what the run log calls each shared sign-in
 * ---
 * ## Setup
 * ```bash
 * npm ci
 * ```
 * ## Variables
 * ```
 * NODE_ENV=production
 * ```
 * ```
 *
 * Nothing secret is ever in the note: a variable whose line is shaped like a secret (`scrubSecrets` would change it)
 * is refused, and network secrets are sealed in the person's vault and added to requests by Cloudflare outside the
 * container, so the bot never sees them.
 *
 * Pure and dependency-free: the gateway, the runner and the app load it.
 */

const { scrubSecrets } = require("./botTranscript.cjs");

const NETWORKS = Object.freeze(["none", "allowlist", "full"]);
const DEFAULT_NETWORK = "allowlist";
const ENVIRONMENTS_FOLDER = "environments";
/** Cloudflare allows 128 intercepts a container; the model API, Context and GitHub take a few of them. */
const MAX_HOSTS = 64;
const MAX_REPOS = 10;
const MAX_LABELS = 20;
const MAX_VARIABLES = 64;
const MAX_VALUE = 1024;
const MAX_SETUP = 20000;

const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
/** Whose environment, where a card names another person's: a handle, with or without `@`. */
const OWNER = /^@?([a-z0-9][a-z0-9._-]{0,63})$/;
/** A name that would land on a bot folder's own files. */
const RESERVED_NAMES = new Set(["about", "mail", "sessions"]);
/** One DNS label; a host is two or more of them, and may start with `*.` for every subdomain. */
const LABEL = /^(?!-)[a-z0-9-]{1,63}(?<!-)$/;
const REPO = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/;
const VARIABLE_KEY = /^[A-Z_][A-Z0-9_]*$/;
/** Variables the run itself sets, which an environment may not replace. */
const RESERVED_KEYS = new Set([
  "PATH",
  "HOME",
  "USER",
  "SHELL",
  "MODEL",
  "MCP_CONFIG",
  "PROMPT",
  "AGENTS",
  "ITEMS",
  "SETUP",
  "REPOS",
  "VARIABLES",
  "CONTEXT_TOKEN",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "GIT_SSL_CAINFO",
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "LD_PRELOAD",
  "LD_LIBRARY_PATH",
  "NODE_OPTIONS",
  "BASH_ENV",
  "ENV",
  "HELPER_WORKTREES",
  "HELPER_WORKTREE",
  "HELPER_WORKTREE_BASE",
  "HELPER_WORKTREE_MAX_MIB",
  "GIT_DIR",
  "GIT_WORK_TREE",
  "GIT_INDEX_FILE",
  "GIT_COMMON_DIR",
  "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES",
]);
/**
 * Environment keys the run itself needs to control: everything reserved plus the git config/exec keys
 * that could point git at a hook or program; benign author/committer variables stay settable.
 */
const DANGEROUS_GIT_KEYS = new Set(["GIT_EXEC_PATH", "GIT_TEMPLATE_DIR", "GIT_ASKPASS", "GIT_PROXY_COMMAND", "GIT_EXTERNAL_DIFF"]);
function reservedVariable(key) {
  if (typeof key !== "string") return false;
  // Existing environments use NOSYSTEM to skip machine defaults. It supplies no config path or command.
  return RESERVED_KEYS.has(key) || (key.startsWith("GIT_CONFIG_") && key !== "GIT_CONFIG_NOSYSTEM") || key.startsWith("GIT_SSH") || DANGEROUS_GIT_KEYS.has(key);
}
/** Headers a network secret may not set: they would change where a request goes or how it is framed. */
const HEADER = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
const FORBIDDEN_HEADERS = new Set(["host", "content-length", "transfer-encoding", "connection", "upgrade", "te", "trailer", "keep-alive", "proxy-authorization", "cookie"]);
const SCHEME = /^[A-Za-z][A-Za-z0-9-]{0,19}$/;
const DEFAULT_HEADER = "Authorization";
const DEFAULT_SCHEME = "Bearer";

/** Whether `key` may name one of an environment's variables. */
function validVariableKey(key) {
  return typeof key === "string" && VARIABLE_KEY.test(key) && !reservedVariable(key);
}

/** Whether `name` may name an environment. */
function validName(name) {
  return typeof name === "string" && NAME.test(name) && !RESERVED_NAMES.has(name);
}

/** A host as an environment lists it (`registry.npmjs.org`, `*.pypi.org`), lower-cased, or null: no scheme, path or port. */
function hostOf(raw) {
  if (typeof raw !== "string") return null;
  const host = raw.trim().toLowerCase().replace(/\.$/, "");
  if (host.length === 0 || host.length > 253) return null;
  const labels = host.startsWith("*.") ? host.slice(2).split(".") : host.split(".");
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) return null;
  // A bare address is never a host name an environment lists.
  if (labels.every((label) => /^\d+$/.test(label))) return null;
  return host;
}

/** Whether `hostname` (from a request) is `pattern` or, for `*.x`, under it. */
function hostMatches(pattern, hostname) {
  const host = String(hostname ?? "").toLowerCase().replace(/\.$/, "");
  if (pattern.startsWith("*.")) return host.endsWith(pattern.slice(1)) && host.length > pattern.length - 1;
  return host === pattern;
}

/** `owner/repo`, or null. */
function repoOf(raw) {
  if (typeof raw !== "string") return null;
  const repo = raw.trim().replace(/\.git$/, "");
  return REPO.test(repo) && !repo.split("/")[1].startsWith(".") ? repo : null;
}

/** Whether `KEY=value` is shaped like a secret: scrubbing it for a transcript would change it. */
function secretShaped(key, value) {
  const line = `${key}=${value}`;
  return scrubSecrets(line) !== line || scrubSecrets(String(value)) !== String(value);
}

/** The header a network secret sets, its canonical spelling, or null. */
function headerOf(raw) {
  if (raw === undefined || raw === null || raw === "") return DEFAULT_HEADER;
  if (typeof raw !== "string" || !HEADER.test(raw.trim()) || FORBIDDEN_HEADERS.has(raw.trim().toLowerCase())) return null;
  return raw.trim();
}

/**
 * The scheme put before a network secret's value: `Bearer` by default for `Authorization`, none for any other header
 * (an `x-api-key` is sent as it is). An empty string asks for none. Null when it is not a word.
 */
function schemeOf(raw, header) {
  if (raw === undefined || raw === null) return String(header).toLowerCase() === "authorization" ? DEFAULT_SCHEME : "";
  if (raw === "") return "";
  return typeof raw === "string" && SCHEME.test(raw.trim()) ? raw.trim() : null;
}

/** The value a network secret's header carries. */
function headerValueOf(scheme, value) {
  return scheme === "" ? value : `${scheme} ${value}`;
}

/** `{owner, name}` of an environment as a card names it: `bot-dev`, with no owner, or another person's `ada/bot-dev`; null when it can't be one. */
function environmentRef(raw) {
  const parts = typeof raw === "string" ? raw.trim().toLowerCase().split("/") : [];
  if (parts.length === 1) return validName(parts[0]) ? { owner: null, name: parts[0] } : null;
  const owner = parts.length === 2 ? OWNER.exec(parts[0])?.[1] : undefined;
  return owner !== undefined && !owner.includes("..") && validName(parts[1]) ? { owner, name: parts[1] } : null;
}

/**
 * Where an environment's note lives: beside a bot card (`bots/<owner>/<bot>/about.md`), or for `<owner>/<name>` beside that
 * person's cards. Null for a card elsewhere.
 */
function environmentPathOf(cardPath, named) {
  const ref = environmentRef(named);
  if (ref === null || typeof cardPath !== "string") return null;
  const parts = cardPath.split("/");
  if (parts.length < (ref.owner === null ? 3 : 4) || parts[parts.length - 1] !== "about.md") return null;
  const bots = ref.owner === null ? parts.slice(0, -2) : [...parts.slice(0, -3), ref.owner];
  return [...bots, ENVIRONMENTS_FOLDER, `${ref.name}.md`].join("/");
}

/** The person whose environment `named` is, when that isn't the folder the card is in; null for the card's own person's. */
function environmentOwnerOf(cardPath, named) {
  const { owner = null } = environmentRef(named) ?? {};
  return owner === null || environmentPathOf(cardPath, named) === environmentPathOf(cardPath, environmentRef(named).name) ? null : owner;
}

/** The environment a card's front matter picks (`<name>`, or `<owner>/<name>`), or null; `{error}` when it names one that can't be. */
function cardEnvironment(props) {
  const raw = props && typeof props === "object" ? props.environment : undefined;
  if (raw === undefined || raw === null || (typeof raw === "string" && raw.trim() === "")) return null;
  const ref = environmentRef(raw);
  if (ref === null) return { error: "invalid" };
  return ref.owner === null ? ref.name : `${ref.owner}/${ref.name}`;
}

// ── The note ──

const unquote = (value) => value.trim().replace(/^(["'])(.*)\1$/, "$2").trim();

/** The note's front matter as `{key: string | string[]}` (one level, lists inline or as `- item` lines), and its body. */
function splitNote(markdown) {
  const text = String(markdown ?? "").replace(/\r\n?/g, "\n");
  const props = {};
  if (!text.startsWith("---\n")) return { props, body: text };
  const end = text.indexOf("\n---", 4);
  if (end === -1) return { props, body: text };
  let current = null;
  for (const line of text.slice(4, end).split("\n")) {
    const item = /^\s+-\s*(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line);
    if (item && current !== null) {
      if (!Array.isArray(props[current])) props[current] = [];
      props[current].push(unquote(item[1].replace(/\s+#.*$/, "")));
      continue;
    }
    const pair = /^([A-Za-z_][A-Za-z0-9_-]*):\s*(.*)$/.exec(line);
    if (!pair) continue;
    current = pair[1].toLowerCase();
    const value = pair[2].replace(/\s+#.*$/, "").trim();
    if (value.startsWith("[") && value.endsWith("]")) {
      props[current] = value.slice(1, -1).split(",").map(unquote).filter((each) => each !== "");
    } else props[current] = value === "" ? [] : unquote(value);
  }
  return { props, body: text.slice(end + 4).replace(/^[^\n]*\n?/, "") };
}

/** The first fenced block under `## <title>`, or null when the section is absent; `{error}` when it has no block. */
function sectionBlock(body, title) {
  const lines = body.split("\n");
  const start = lines.findIndex((line) => new RegExp(`^##\\s+${title}\\s*$`, "i").test(line.trim()));
  if (start === -1) return null;
  let open = -1;
  let fence = "";
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (open === -1) {
      if (/^#{1,2}\s/.test(line)) break;
      const opened = /^(`{3,}|~{3,})/.exec(line.trim());
      if (opened) {
        open = i;
        fence = opened[1];
      }
      continue;
    }
    if (line.trim() === fence) return lines.slice(open + 1, i).join("\n");
  }
  return { error: `the ${title} section needs one fenced block` };
}

/** `claude-code/account-1=team`: a sign-in's harness and slot, and its label, a short word. An email is not one. */
const ACCOUNT_LABEL = /^([a-z0-9-]{1,40}\/[a-z0-9-]{1,40})\s*=\s*([a-z0-9][a-z0-9-]{0,23})$/;

/** What people call each shared sign-in, for the run log. A line that isn't one is left out: a label never stops a run. */
function accountLabels(raw) {
  const labels = {};
  for (const each of listOf(raw).slice(0, MAX_LABELS)) {
    const [, step, label] = ACCOUNT_LABEL.exec(String(each).trim()) ?? [];
    if (step) labels[step] = label;
  }
  return labels;
}

const listOf = (value) => (Array.isArray(value) ? value : typeof value === "string" && value.trim() !== "" ? [value] : []);

/**
 * An environment from its note: `{environment: {name, network, hosts, repos, setup, variables}}` or `{error}`, the
 * first thing wrong, said so its person can fix it. `variables` is `{KEY: value}`; `setup` is the script or "".
 */
function parseEnvironment(markdown, named) {
  const { name } = environmentRef(named) ?? {};
  if (name === undefined) return { error: "an environment's name is lower-case letters, digits and dashes, up to 40" };
  const { props, body } = splitNote(markdown);
  const networkRaw = typeof props.network === "string" ? props.network.trim().toLowerCase() : "";
  if (networkRaw !== "" && !NETWORKS.includes(networkRaw)) return { error: `network is one of ${NETWORKS.join(", ")}` };
  const network = networkRaw === "" ? DEFAULT_NETWORK : networkRaw;

  const hosts = [];
  for (const raw of listOf(props.hosts)) {
    const host = hostOf(raw);
    if (host === null) return { error: `hosts: ${String(raw).slice(0, 80)} isn't a host name (no https://, path or port)` };
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length > MAX_HOSTS) return { error: `hosts holds up to ${MAX_HOSTS}` };

  const repos = [];
  for (const raw of listOf(props.repos)) {
    const repo = repoOf(raw);
    if (repo === null) return { error: `repos: ${String(raw).slice(0, 80)} isn't owner/repo` };
    if (!repos.includes(repo)) repos.push(repo);
  }
  if (repos.length > MAX_REPOS) return { error: `repos holds up to ${MAX_REPOS}` };

  const setupBlock = sectionBlock(body, "Setup");
  if (setupBlock !== null && typeof setupBlock === "object") return setupBlock;
  const setup = (setupBlock ?? "").trim();
  if (setup.length > MAX_SETUP) return { error: `the setup script is up to ${MAX_SETUP} characters` };

  const variablesBlock = sectionBlock(body, "Variables");
  if (variablesBlock !== null && typeof variablesBlock === "object") return variablesBlock;
  const variables = {};
  for (const raw of (variablesBlock ?? "").split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const at = line.indexOf("=");
    const key = at === -1 ? line : line.slice(0, at).trim();
    if (at === -1 || !VARIABLE_KEY.test(key)) return { error: `variables: ${key.slice(0, 60)} isn't a name like NODE_ENV (capitals, digits, _)` };
    if (reservedVariable(key)) return { error: `variables: ${key} is set by the run itself` };
    const value = unquote(line.slice(at + 1));
    if (value.length > MAX_VALUE || /[\0\n]/.test(value)) return { error: `variables: ${key}'s value is one line of up to ${MAX_VALUE} characters` };
    if (secretShaped(key, value)) return { error: `variables: ${key} looks like a secret. Save it as a network secret for its host instead, so the bot never sees it` };
    variables[key] = value;
  }
  if (Object.keys(variables).length > MAX_VARIABLES) return { error: `variables holds up to ${MAX_VARIABLES}` };

  const accounts = accountLabels(props.accounts);
  return { environment: { name, network, hosts, repos, setup, variables, ...(Object.keys(accounts).length > 0 ? { accounts } : {}) } };
}

module.exports = {
  NETWORKS,
  DEFAULT_NETWORK,
  ENVIRONMENTS_FOLDER,
  DEFAULT_HEADER,
  DEFAULT_SCHEME,
  MAX_HOSTS,
  MAX_REPOS,
  validName,
  validVariableKey,
  hostOf,
  hostMatches,
  repoOf,
  secretShaped,
  headerOf,
  schemeOf,
  headerValueOf,
  environmentRef,
  environmentPathOf,
  environmentOwnerOf,
  cardEnvironment,
  parseEnvironment,
};
