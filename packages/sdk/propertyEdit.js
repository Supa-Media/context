import { noteProperties } from "./properties.js";
import { sameNote } from "./identity.js";
import { setNoteProperty } from "./setProperty.js";
import { isWritableProperty, whyNotWritable } from "./writable.js";

const MAX_CHANGES = 32;
const MAX_KEY = 128;

function checkBatch(changes) {
  if (!Array.isArray(changes) || changes.length < 1 || changes.length > MAX_CHANGES) return "a patch takes 1 to 32 changes";
  for (const item of changes) {
    if (!Array.isArray(item) || item.length !== 2 || typeof item[0] !== "string" || !item[0] || item[0].length > MAX_KEY) {
      return "each change needs a property name of 1 to 128 characters and a value";
    }
  }
}

// The app can have an offline draft, while the gateway patches the version it reads.
// Both use this pure transform. The host owns conditional persistence and authorization.
export function patchProperties(source, changes) {
  const error = checkBatch(changes);
  if (error) return { error };
  let text = source;
  for (const [key, value] of changes) {
    if (!isWritableProperty(key)) return { error: whyNotWritable(key) };
    const changed = setNoteProperty(text, key, value, { simple: true });
    if ("error" in changed) return changed;
    text = changed.text;
  }
  return { text };
}

export const propertyEdit = Object.freeze({
  id: "notes.properties",
  agent: { family: "write", name: "save", tool: "write_note" },
  field: "properties",
  schema: {
    type: "array", minItems: 1, maxItems: MAX_CHANGES,
    description: "Patch front matter on an existing Markdown note with expected_etag. Each entry has key and value (text, a list of words or null to remove). Replace a list with a list, including [] to empty it. Pass no content or other edits.",
    items: {
      type: "object", required: ["key", "value"], additionalProperties: false,
      properties: {
        key: { type: "string", minLength: 1, maxLength: MAX_KEY },
        value: { type: ["string", "array", "null"], items: { type: "string" } },
      },
    },
  },
  apply: patchProperties,
  // A list sends composed Markdown. Replay one scalar edit to prove that
  // the selected route cannot also rewrite managed fields or the body.
  matchesCell(before, after) {
    const from = noteProperties(before);
    const to = noteProperties(after);
    for (const key of new Set([...Object.keys(from), ...Object.keys(to)])) {
      if (Array.isArray(from[key]) || Array.isArray(to[key]) || from[key] === to[key]) continue;
      return patchProperties(before, [[key, to[key] ?? null]]).text === after;
    }
    return false;
  },
  sameNote,
  mcp(path, expected_etag, changes) {
    const error = checkBatch(changes);
    if (error) throw new TypeError(error);
    return { name: "write", arguments: { action: "save", path, expected_etag,
      args: { properties: changes.map(([key, value]) => ({ key, value })) } } };
  },
});
