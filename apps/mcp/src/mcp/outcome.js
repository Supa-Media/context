/**
 * EVERY CHANGE ENDS WITH ONE LINE SAYING WHAT HAPPENED (the owner, 2026-10-28).
 *
 * An agent reading prose had to guess whether a change had landed: a
 * conflict, a refusal and a success were told apart by their wording, and a
 * client that misread one retried a change that had already been made, or
 * stopped at one that had not. So an MCP client's answer to any tool that
 * writes carries a second text block,
 *
 *   outcome: {"applied":true,"path":"…","visibility":"team","etag":"…"}
 *   outcome: {"applied":false,"error":"CONFLICT"}
 *
 * read off the answer the tool already gave, in one place, so no tool can
 * forget it. It opens with a newline: Claude Code joins text blocks with no
 * separator, which ran the line into the prose before it. A second block rather than `structuredContent`: some clients
 * show only that field when it is present, and the prose (a conflict's text
 * to merge into) must reach the model whole. Only for MCP clients: Tex and
 * the other agents of ours read the first block, and pay for every word.
 */

import { toolIsWriting } from "../tools/registry.js";
import { v2ToolDefinitions } from "../tools/v2/schemas.js";

/** Whether the tool a client called by `name` (either era's) changes anything. */
function writes(name) {
  if (name === "device_shares" || name === "device_read") return false;
  const v2 = v2ToolDefinitions().find((tool) => tool.name === name);
  return v2 ? v2.annotations?.readOnlyHint !== true : toolIsWriting(name);
}

/** Error codes, by how the refusal opens, first match wins. */
const ERROR_CODES = [
  [/^conflict\b/i, "CONFLICT"],
  [/^not found\b/i, "NOT_FOUND"],
  [/^permission denied\b/i, "FORBIDDEN"],
  [/^confirmation required\b/i, "CONFIRMATION_REQUIRED"],
  // The sharing judge, and an approval it waits for (`tools/session.js`).
  [/^Not done(?: yet)?: this would\b/, "NEEDS_PERSON"],
  [/^Held for their\b/, "NEEDS_PERSON"],
  [/^unknown tool\b/i, "UNKNOWN_TOOL"],
  [/^(?:invalid|unsupported)\b|\bmust (?:be|end|name)\b|\bis required\b|\bnot both\b|\bcannot be combined\b/i, "INVALID_ARGUMENT"],
  [/\b(?:right now|try again|safely)\b/i, "UNAVAILABLE"],
];

/** The first line of the answer that names what it changed: `<verb>: <path>[ → <path>]`. */
// `moved note: a → b` and `moved folder: a/ → b/` (the row moves, `tools/moves/queuedFolder.js`, `objectMove.js`) name
// what moved before the colon; the path is after it (2026-11-03: archive answered `"path":"note:"`).
const CHANGED = /^(written|saved|visibility changed|unchanged|moved|archived|encrypted|decrypted|commented|proposed|remembered in)(?: (?:note|folder))?[: ] ?(\S+)(?: → (\S+))?/m;
const ETAG = /\(etag ([^\s)]+)\)|^(?:new_)?etag: (\S+)$/m;
const VISIBILITY = /^(?:visibility|to): (private|team)\b/m;

/**
 * Whether the call only asked what would happen (`dry_run`, top level or in the v2 tools' `args`). A dry run changes
 * nothing, so its outcome says `applied: false` and `dry_run: true`, never that it applied (bug report
 * CONTEXT-LC-MOBILE-65, Dec 2: a move_folder dry run answered `applied: true` with nothing moved).
 *
 * **Only the spelling the tools honour.** `dispatch.js` and `tools/workspaces.js` both read `args.dry_run === true`,
 * and nothing reads a camelCase `dryRun`, so a call spelling it that way is a real change. Reading it here as a dry
 * run would answer `applied: false` for a change that applied, which is the one direction this line must never get
 * wrong: a client that believes nothing happened makes it happen again. A reader of a claim is never more generous
 * than the code that acted on it.
 */
function isDryRun(args) {
  if (!args || typeof args !== "object") return false;
  const nested = args.args && typeof args.args === "object" ? args.args : null;
  return args.dry_run === true || nested?.dry_run === true;
}

/** What `result` says happened, as data, or null for a tool that only reads. `args` are the call's arguments. */
export function outcomeOf(name, result, args) {
  if (!result || typeof result !== "object" || !writes(name)) return null;
  // A tool that changed several things says so itself (`tools/v2/saveMany.js`): its prose names no one path to read.
  if (result.ownOutcome && typeof result.ownOutcome === "object") return result.ownOutcome;
  const text = typeof result.content?.[0]?.text === "string" ? result.content[0].text : "";
  if (result.isError === true) {
    const code = result.held === true ? "NEEDS_PERSON" : ERROR_CODES.find(([pattern]) => pattern.test(text))?.[1] ?? "FAILED";
    return { applied: false, error: code };
  }
  const outcome = isDryRun(args) ? { applied: false, dry_run: true } : { applied: true };
  const changed = CHANGED.exec(text);
  if (changed) {
    if (changed[1] === "unchanged") outcome.unchanged = true;
    outcome.path = changed[3] ?? changed[2];
  }
  const visibility = VISIBILITY.exec(text);
  if (visibility) outcome.visibility = visibility[1];
  const etag = ETAG.exec(text);
  if (etag) outcome.etag = etag[1] ?? etag[2];
  return outcome;
}

/** `result` with its outcome block added, when it has one. Never throws. */
export function withOutcome(name, result, args) {
  try {
    const outcome = outcomeOf(name, result, args);
    // A tool's own `ownOutcome` is said as the line, never sent as a field of the answer.
    const { ownOutcome: _own, ...answer } = result ?? {};
    if (outcome === null || !Array.isArray(result.content)) return _own === undefined ? result : answer;
    return { ...answer, content: [...answer.content, { type: "text", text: `\noutcome: ${JSON.stringify(outcome)}` }] };
  } catch {
    return result;
  }
}
