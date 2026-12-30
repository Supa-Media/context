/**
 * A v2 call (the six's), translated into the one existing tool call it stands for.
 *
 * Runs first in `callToolForSession`, before routing, so everything that
 * decides authority (the context a call reaches, the write gate, the egress
 * gate, argument validation against the existing tool's schema, audit) sees
 * the translated call and decides it exactly as it did before v2. This file
 * decides nothing about access: every answer it can give is a function of the
 * caller's own arguments and the published action table.
 *
 * Moved from `apps/mcp/src/tools/v2/translate.js`, which hands it the live schemas and the call's app, so Tex
 * translates a six call with the same code, against its catalog snapshot.
 */
"use strict";

const { validateArguments } = require("../texShared/toolArguments.cjs");
const { ACTION_TOOLS, ACTIONS, HUMAN_TOOL, actionOf, toHuman } = require("./toolActions.cjs");
const { translateFetch, translateSearch } = require("./v2SearchFetch.cjs");

/** v2 names that are translated here. `orient` is answered by itself. */
const TRANSLATED_TOOLS = new Set([...ACTION_TOOLS, HUMAN_TOOL, "search", "fetch"]);

/** Longest action name echoed back in a refusal. */
const ECHO_CAP = 40;

function listOf(actions, suggestAction) {
  return Object.keys(actions).filter(suggestAction).join(", ");
}

/**
 * `{ params }` to call instead, or `{ error }` to answer with.
 *
 * @param {{name?: string, arguments?: object}} params
 * @param {{schemaFor: Function, coerce: Function, app: {client?: string | null}}} reading
 *   the advertised schema for a name, the coercion against it, and the app the call came from: the gateway's live
 *   ones (`apps/mcp/src/tools/v2/translate.js`), or Tex's catalog snapshot (in Tex's repository).
 */
function translateV2Params(params, { schemaFor, coerce, app, previewEnabled = () => false, suggestAction = () => true }) {
  const name = params?.name;
  if (!TRANSLATED_TOOLS.has(name)) return { params };
  // Read as the advertised types first, as `routeToolCall` does: an app
  // whose copy of `args` has no type sends it as JSON text.
  const supplied = coerce(name, params?.arguments);
  const args = supplied && typeof supplied === "object" && !Array.isArray(supplied) ? supplied : {};

  const schema = schemaFor(name);
  if (schema) {
    const refusal = validateArguments(schema, args);
    if (refusal) return { error: refusal };
  }

  let translated;
  if (name === "search") translated = translateSearch(args, app);
  else if (name === "fetch") translated = translateFetch(args, app);
  else if (name === HUMAN_TOOL) translated = translateHuman(args);
  else translated = translateAction(name, args, previewEnabled, suggestAction);
  if (translated.error) return { error: translated.error };

  const out = { ...translated.arguments };
  const addressed = addressing(args, out);
  if (addressed.error) return { error: addressed.error };
  return { params: { ...params, name: translated.name, arguments: out }, v2: { tool: name, action: translated.action } };
}

function translateAction(tool, args, previewEnabled, suggestAction) {
  const actions = Object.fromEntries(Object.entries(ACTIONS[tool]).filter(([, entry]) => !entry.preview || previewEnabled(entry.preview)));
  const action = actionOf(tool, args);
  if (typeof action !== "string" || action === "") {
    return { error: `${tool} needs an action: one of ${listOf(actions, suggestAction)}. Call it again with one of those; orient lists what each takes.` };
  }
  if (!Object.hasOwn(actions, action)) {
    const shown = action.length > ECHO_CAP ? `${action.slice(0, ECHO_CAP)}…` : action;
    return {
      error: `${tool} has no action "${shown}". Its actions: ${listOf(actions, suggestAction)}. Call it again with one of those; orient lists what each takes.`,
    };
  }
  const entry = actions[action];
  const { inner, lifted } = liftAddressing(args.args);
  const call = { path: args.path, content: args.content, expected_etag: args.expected_etag, args: inner };
  return { name: entry.tool, arguments: { ...entry.take(call), ...lifted }, action };
}

function translateHuman({ context: _context, mailbox: _mailbox, person_said: _said, args: more, ...fields }) {
  const { inner, lifted } = liftAddressing(more);
  return { name: "write_note", arguments: { ...toHuman({ ...fields, args: inner }), ...lifted }, action: HUMAN_TOOL };
}

/** Arguments that address the call, never the action's own. */
const ADDRESSING = ["context", "mailbox", "person_said"];

/**
 * `context`, `mailbox` and `person_said` written inside `args`, taken out before the action reads it: an action that
 * nests its args (mail, comment, upload) would otherwise carry them one level down, where routing never looks, and
 * refuse them as unknown (`mail.mailbox`, 2026-11-25: join's answer says to pass the mailbox on every call, and a bot
 * put it in args). A blank mailbox or person_said is the field left empty and is dropped.
 */
function liftAddressing(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !ADDRESSING.some((key) => Object.hasOwn(raw, key))) return { inner: raw, lifted: {} };
  const inner = { ...raw };
  const lifted = {};
  for (const key of ADDRESSING) {
    if (!Object.hasOwn(inner, key)) continue;
    const value = inner[key];
    delete inner[key];
    // A blank mailbox or person_said is the field left empty; a blank context is carried up, where routing refuses it.
    if (value === undefined || (key !== "context" && (value === null || (typeof value === "string" && value.trim() === "")))) continue;
    lifted[key] = value;
  }
  return { inner, lifted };
}

/**
 * `context`, `mailbox` and `person_said` belong to the call, not the action: carried to the
 * top of the translated arguments, where routing reads them. One written
 * inside `args` counts too, but a call that names two different contexts is
 * refused rather than guessed at.
 */
function addressing(args, out) {
  for (const key of ["context", "mailbox", "person_said"]) {
    const outer = key !== "context" && typeof args[key] === "string" && args[key].trim() === "" ? undefined : args[key];
    const inner = out[key];
    if (outer !== undefined && inner !== undefined && outer !== inner) {
      return { error: `that call names two different values for ${key}; pass it once.` };
    }
    if (outer !== undefined) out[key] = outer;
  }
  return {};
}

module.exports = { TRANSLATED_TOOLS, translateV2Params };
