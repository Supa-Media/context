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

import { disabledToolNames } from "../plugins/enablement.js";
import { ACTIONS } from "../tools/v2/actions.js";
import { PRIVATE_TIER_ONLY_TOOLS, STAFF_ONLY_TOOLS, toolDefinitions } from "../tools/registry.js";
import { V2_TOOLS } from "../tools/advertised.js";
import { appOf, liveToolListSection } from "../tools/liveList.js";
import { FETCH_ACTIONS, SEARCH_ACTIONS, rowLine } from "./searchFetchActions.js";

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
function visibleTo(scope, entry, store) {
  if (entry.preview && store?.env?.[entry.preview] !== "on") return false;
  return scope === "private" || !PRIVATE_TIER_ONLY_TOOLS.has(entry.tool);
}

/** Every action of one family the connection at `scope` may be told about, as `[name, entry]`. */
function actionsOf(family, scope, store, disabled) {
  return Object.entries(ACTIONS[family] || {}).filter(([name, entry]) => !disabled?.has(name) && visibleTo(scope, entry, store));
}

/** Every action name across the families this scope may see, for `orient about:` and its error. */
export function actionNames(scope, store, disabled) {
  return ACTION_FAMILIES.flatMap((family) => actionsOf(family, scope, store, disabled).map(([name]) => name));
}

/** The family an action name belongs to, with its entry, or null. */
export function findAction(name, scope, store) {
  for (const family of ACTION_FAMILIES) {
    if (!Object.hasOwn(ACTIONS[family], name)) continue;
    const entry = ACTIONS[family][name];
    if (visibleTo(scope, entry, store)) return { family, name, entry };
  }
  return null;
}

/** The connection's tools as tools/list offers them, or null where the listing cannot be read. */
async function offeredToolsOf(store, disabled) {
  if (typeof store?.offeredTools !== "function") return toolDefinitions().filter((tool) => V2_TOOLS.has(tool.name));
  try {
    return await store.offeredTools(disabled);
  } catch {
    return null;
  }
}

/** The whole manual: the six tools, every action, and the fetch ids. */
export async function toolsManual(store, scope) {
  const disabled = await disabledToolNames(store);
  const offered = await offeredToolsOf(store, disabled);
  if (offered === null) {
    return "## Context's tools\n\nThe tool list could not be read just now; try again in a moment.";
  }
  const offeredNames = new Set(offered.map((tool) => tool.name));
  const families = ACTION_FAMILIES.filter((family) => offeredNames.has(family) && actionsOf(family, scope, store, disabled).length > 0).map((family) => {
    const lines = actionsOf(family, scope, store, disabled).filter(([, entry]) => !STAFF_ONLY_TOOLS.has(entry.tool) || offeredNames.has(entry.tool)).map(([name, entry]) => {
      const { note } = shapeOf(entry);
      const top = note.length ? `top level: ${note.join(", ")}; ` : "";
      return `  - ${name} — ${entry.summary}\n    ${top}args: ${actionArguments(entry)}`;
    });
    return `### ${family}\n${lines.join("\n")}`;
  });
  // Every tool that carries actions names each one on its own line (Dev, 2026-12-13): search's and fetch's from
  // `searchFetchActions.js`, the three families' from their rows; the most used get a line there too.
  const familyNames = Object.fromEntries(
    ACTION_FAMILIES.map((family) => [family, actionsOf(family, scope, store, disabled).filter(([, entry]) => !STAFF_ONLY_TOOLS.has(entry.tool) || offeredNames.has(entry.tool)).map(([name]) => name)])
  );
  const toolActions = (name) => {
    const rows = name === "search" ? SEARCH_ACTIONS : name === "fetch" ? FETCH_ACTIONS : null;
    if (rows) return { names: rows.map((row) => row.name), hot: rows.filter((row) => row.hot).map((row) => `${row.name} — ${row.line}`) };
    return familyNames[name]?.length ? { names: familyNames[name] } : null;
  };
  return [
    liveToolListSection(offered, appOf(store), toolActions) +
      "\n\n`orient about: \"<action>\"` gives any action in full: its arguments and how to call it.",
    "## Actions\n\n" +
      "`write`, `manage` and `send` each take `action`, and an action's own arguments go in `args`. " +
      "`write` takes a note's `path`, `content` and `expected_etag` at the top level; an action that " +
      "does not name a note takes none. `orient about: \"<action>\"` gives one action in full.\n\n" +
      families.join("\n\n"),
    "## search\n\n`search` takes `query` and, in `args`, what picks its action:\n" + SEARCH_ACTIONS.map(rowLine).join("\n"),
    "## fetch\n\n`fetch` takes one `id`; the id, and some args, pick its action:\n" + FETCH_ACTIONS.map(rowLine).join("\n"),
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
