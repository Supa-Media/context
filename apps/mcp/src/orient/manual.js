/**
 * `orient about: "tools"` and `orient about: "<action>"`: the manual of the
 * six tools and of every action the write, manage and send tools carry.
 *
 * Nothing here is written by hand except the fetch ids, which are the
 * gateway's own spellings. The tools are the connection's offered list
 * (`store.offeredTools`), their arguments are read off the advertised schemas,
 * and the actions are the rows of `tools/v2/actions.js`, so a new action shows
 * here the moment it is a row there.
 */

import { ACTIONS } from "../tools/v2/actions.js";
import { PRIVATE_TIER_ONLY_TOOLS, STAFF_ONLY_TOOLS, toolDefinitions } from "../tools/registry.js";
import { V2_TOOLS } from "../tools/advertised.js";
import { appOf, liveToolListSection } from "../tools/liveList.js";

/** The write-family tools that carry actions, in the order the six are listed. */
const ACTION_FAMILIES = ["write", "manage", "send"];

// What an action takes where, and its argument line: the contract Tex reads too (`texContract/actionManual.cjs`).
import { actionArguments as actionArgumentsOf, shapeOf as shapeWith } from "../../../../packages/shared/src/texContract/actionManual.cjs";

/** What an action's `take` puts where, against its live carrier. */
const shapeOf = (entry, carrier = carrierOf(entry)) => shapeWith(entry, carrier);

/** The advertised tool an action is carried by. */
function carrierOf(entry) {
  // An action with no listed tool of its own (`save_many`) carries its shape on its row.
  return entry.carrier ?? toolDefinitions().find((tool) => tool.name === entry.tool) ?? null;
}

/**
 * The argument list an action takes, from its carrying tool's schema: the
 * advertised one, or `carrier` where the caller holds its own definition
 * (the texting assistant's, `agent/sixTools.js`).
 */
export function actionArguments(entry, carrier = carrierOf(entry)) {
  return actionArgumentsOf(entry, carrier);
}

/**
 * Whether a connection at this scope is told about an action. An action whose
 * tool is private-tier only (`PRIVATE_TIER_ONLY_TOOLS`, e.g. share_link) is not
 * named to a connection that reads no private notes, exactly as the tool
 * itself is not offered to it.
 */
function visibleTo(scope, entry) {
  return scope === "private" || !PRIVATE_TIER_ONLY_TOOLS.has(entry.tool);
}

/** Every action of one family the connection at `scope` may be told about, as `[name, entry]`. */
function actionsOf(family, scope) {
  return Object.entries(ACTIONS[family] || {}).filter(([, entry]) => visibleTo(scope, entry));
}

/** Every action name across the families this scope may see, for `orient about:` and its error. */
export function actionNames(scope) {
  return ACTION_FAMILIES.flatMap((family) => actionsOf(family, scope).map(([name]) => name));
}

/** The family an action name belongs to, with its entry, or null. */
export function findAction(name, scope) {
  for (const family of ACTION_FAMILIES) {
    if (!Object.hasOwn(ACTIONS[family], name)) continue;
    const entry = ACTIONS[family][name];
    if (visibleTo(scope, entry)) return { family, name, entry };
  }
  return null;
}

/** The connection's tools as tools/list offers them, or null where the listing cannot be read. */
async function offeredToolsOf(store) {
  if (typeof store?.offeredTools !== "function") return toolDefinitions().filter((tool) => V2_TOOLS.has(tool.name));
  try {
    return await store.offeredTools();
  } catch {
    return null;
  }
}

const SEARCH_ARGS = [
  "- `prefix`: a folder to search within; the archive is left out of every other search, so prefix `archive/` searches it",
  "- `grep: true`: every line holding `query` exactly, with its line number, in every note you may read in one workspace, nothing ranked or left out; `regex: true` for a regex (ripgrep's syntax), `case: true` to match case, `files` a glob to narrow the notes, `limit`, and `cursor` from the last answer to go on",
  "- `glob: true`: the note paths `query` matches (`projects/**/status.md`, `*.md`), with `limit` and `cursor`",
  "- `from`, `to` (YYYY-MM-DD, at most 14 days): every note line naming each day",
  "- `email: true`: their Gmail, live, in Gmail's search syntax",
  "- `texts: true` with `with`, `since`: their texts, when their Mac backs them up",
].join("\n");

const FETCH_IDS = [
  "- a note path, e.g. `projects/togather/status.md`: that note",
  "- a file path, e.g. a PDF, Word, Excel or picture file a note links (an email's attachments): the words in it; a long one in parts with args `{ from }`, and a CSV's totals with args `{ summary: { by, where: [{ column, contains }], dates } }`",
  "- a folder path ending in `/`, e.g. `projects/`: lists it",
  "- `calendar:` with args `{ date: \"YYYY-MM-DD\", days, account? }`: what is on their calendar that day (and the days after), from every connected account, or only the connected address `account` names",
  "- `meetings:`, `messages:`, `contacts:`, `activity:`, `changes:`, `comments:` (the comments for you), `links:`, `vault:`, `plugins:`, `access:`: each kind, listed or read by id",
  "- `apps:`: the apps the person connects through Context (and which need the browser instead); `apps:<app>` lists one's tools, and with args `{ tool, arguments }` runs a read",
  "- `texts:`: their text conversations (iMessage and SMS), when their Mac backs them up; `texts:<id>`, from it or from `search` with args `{ texts: true, with, since }`, reads one, with args `{ since, before, limit }`",
  "- `email:<address>/<id>`, from `search` with args `{ email: true }`: one email read live from their Gmail; args `{ attachment }` reads one of its files (with `from` and `summary` as for a file)",
  "- a note or folder path (a project's board, an area with its chart), or `map:`, `mail:`, `home:` (the live map, Agent Mail, the front page), with args `{ render: true, width? }`: a PNG of that page in the Context app as the person sees it; `width` 1440 (the default) or 390 for a phone. Show the person the picture",
  "- `chat:`: their Google Chat spaces, with ids; `chat:<spaces/…>` reads one live, newest messages, args `{ limit }`, and `chat:` with args `{ to }` (a work email) reads the direct message with that person",
].join("\n");

/** The whole manual: the six tools, every action, and the fetch ids. */
export async function toolsManual(store, scope) {
  const offered = await offeredToolsOf(store);
  if (offered === null) {
    return "## Context's tools\n\nThe tool list could not be read just now; try again in a moment.";
  }
  const offeredNames = new Set(offered.map((tool) => tool.name));
  const families = ACTION_FAMILIES.filter((family) => offeredNames.has(family) && actionsOf(family, scope).length > 0).map((family) => {
    const lines = actionsOf(family, scope).filter(([, entry]) => !STAFF_ONLY_TOOLS.has(entry.tool) || offeredNames.has(entry.tool)).map(([name, entry]) => {
      const { note } = shapeOf(entry);
      const top = note.length ? `top level: ${note.join(", ")}; ` : "";
      return `  - ${name} — ${entry.summary}\n    ${top}args: ${actionArguments(entry)}`;
    });
    return `### ${family}\n${lines.join("\n")}`;
  });
  return [
    liveToolListSection(offered, appOf(store)),
    "## Actions\n\n" +
      "`write`, `manage` and `send` each take `action`, and an action's own arguments go in `args`. " +
      "`write` takes a note's `path`, `content` and `expected_etag` at the top level; an action that " +
      "does not name a note takes none. `orient about: \"<action>\"` gives one action in full.\n\n" +
      families.join("\n\n"),
    "## Search args\n\n`search` takes `query` and, in `args`:\n" + SEARCH_ARGS,
    "## Fetch ids\n\n`fetch` takes one id:\n" + FETCH_IDS,
  ].join("\n\n");
}

/**
 * One action in full: its carrying tool's whole description, its arguments,
 * and how to call it in v2.
 *
 * @param {{family: string, name: string, entry: object}} found from `findAction`
 */
export function actionManual({ family, name, entry }) {
  const tool = carrierOf(entry);
  const { note, nested } = shapeOf(entry);
  const shownNote = note.length ? `path: "<note>", ` : "";
  const call =
    name === "save"
      ? `${family} { path: "<note>", content: "<markdown>", expected_etag: "<etag>" }`
      : `${family} { action: "${name}", ${shownNote}args: {...} }`;
  return [
    `# ${name}`,
    `${family} → \`${entry.tool}\`: ${entry.summary}`,
    `Arguments${nested ? ` (in \`args\`, under \`${nested}\`)` : " (in `args`)"}: ${actionArguments(entry)}`,
    note.length ? `Top level: ${note.join(", ")}.` : "",
    `How to call it: \`${call}\``,
    tool?.description ? `## \`${entry.tool}\`, whole description\n\n${tool.description}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}
