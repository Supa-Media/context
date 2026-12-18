/**
 * A call's arguments read against a tool's advertised schema, before it is checked (`toolArguments.cjs`). Moved from
 * `apps/mcp/src/tools/advertised.js` (`coercedArguments`, which hands it the live schema), so Tex reads the six's
 * calls against its catalog snapshot the same way.
 */
"use strict";

/**
 * `args` read against `schema`: the arguments with each top-level value a stale client sent as text read
 * as the type the advertised schema gives it, or `args` itself when nothing
 * needs reading.
 *
 * A client builds a call from its own copy of a tool. A property that copy
 * does not show has no type there, so a client such as Claude Code sends
 * what the model wrote as a string: `orient { tools: true }` arrived as
 * `tools: "true"` on 2026-10-15 and was refused. Every non-string argument
 * added after a client connected would be refused the same way, which
 * defeats `orient`'s live tool list (`tools/liveList.js`).
 *
 * Narrow on purpose. Only a top-level string, only where the schema's type
 * has no `string` in it (so a path or a note body is never reinterpreted),
 * and only text that is exactly that type: `true`/`false`, a whole number
 * for an integer, a finite number, or JSON that parses to an object or an
 * array. Anything else is left as sent, and `toolArgumentRefusal` refuses it
 * exactly as before; the result is validated in full either way.
 */
/**
 * Whether `value`, an object sent for a property whose schema names its verb `action` and has no `op`, names that verb
 * `op` instead. The Lab and Tex's own actions call their verb `op`, so an agent reaches for it here too: Tex sent
 * `site: { op: "publish" }` in a Lab replay (Dev, 2026-12-11) and was refused. Read as `action`, and still checked in full.
 */
function opMeantAction(property, value) {
  const inner = property?.properties;
  return (
    property?.type === "object" &&
    inner !== null && typeof inner === "object" &&
    Object.hasOwn(inner, "action") && !Object.hasOwn(inner, "op") &&
    value !== null && typeof value === "object" && !Array.isArray(value) &&
    typeof value.op === "string" && value.action === undefined
  );
}

function coercedBySchema(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return args;
  const properties = schema?.properties;
  if (!properties) return args;
  const required = new Set(Array.isArray(schema.required) ? schema.required : []);
  let out = args;
  for (const [key, value] of Object.entries(args)) {
    if (Object.hasOwn(properties, key) && opMeantAction(properties[key], value)) {
      if (out === args) out = { ...args };
      const { op, ...rest } = value;
      out[key] = { ...rest, action: op };
      continue;
    }
    if (typeof value !== "string" || !Object.hasOwn(properties, key)) continue;
    if (!required.has(key) && blankIsAbsent(key, properties[key], value)) {
      if (out === args) out = { ...args };
      delete out[key];
      continue;
    }
    const read = readAs(properties[key]?.type, value);
    if (read === undefined) continue;
    if (out === args) out = { ...args };
    out[key] = read;
  }
  return out;
}

/**
 * Strings a blank never sets: a mailbox, the person's words, the etag a write read, an orient mark. None has a
 * meaning as `""`. A blank `context` (or `source_context`, `destination_context`) is not here: it is refused, since
 * serving the connected workspace instead is the quiet version of writing into the wrong one
 * (`test/crossContext/orientation.test.mjs`).
 */
const BLANK_MEANS_UNSET = new Set(["mailbox", "person_said", "expected_etag", "since"]);

/**
 * An optional argument sent blank, which a client that fills every field it is shown sends for each one it means
 * to leave out (Grok, 2026-11-25: `url: ""` beside `data`, `tools: ""`, `insert: ""`). A blank is read as absent
 * only where it can mean nothing else: a property whose type has no string in it, one whose `enum` has no `""`,
 * and the strings in `BLANK_MEANS_UNSET`. A blank note body, path or name is left as sent, so a
 * cleared field (set_area's `whose: ""`) still clears.
 */
function blankIsAbsent(key, property, text) {
  if (text.trim() !== "") return false;
  if (BLANK_MEANS_UNSET.has(key)) return true;
  const types = Array.isArray(property?.type) ? property.type : [property?.type];
  if (property?.type !== undefined && !types.includes("string")) return true;
  return Array.isArray(property?.enum) && !property.enum.includes(text);
}

/** `text` as one of `type`'s non-string types, or `undefined` when it is not one. */
function readAs(type, text) {
  const types = Array.isArray(type) ? type : [type];
  if (types.includes("string") || types.includes(undefined)) return undefined;
  for (const each of types) {
    if (each === "boolean" && (text === "true" || text === "false")) return text === "true";
    if (each === "integer" && /^-?\d{1,15}$/.test(text)) return Number(text);
    if (each === "number" && /^-?\d+(\.\d+)?$/.test(text)) return Number(text);
    if (each === "object" || each === "array") {
      let parsed;
      try {
        parsed = JSON.parse(text);
      } catch {
        continue;
      }
      const isArray = Array.isArray(parsed);
      if (each === "array" ? isArray : parsed !== null && typeof parsed === "object" && !isArray) return parsed;
    }
  }
  return undefined;
}

module.exports = { coercedBySchema };
