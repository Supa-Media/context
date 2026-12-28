import { setNoteProperty } from "./setProperty.js";
import { isWritableProperty, whyNotWritable } from "./writable.js";

// The app can have an offline draft, while the gateway patches the version it reads.
// Both use this pure transform. The host owns conditional persistence and authorization.
export function patchProperties(source, changes) {
  let text = source;
  for (const [key, value] of changes) {
    if (typeof key !== "string") return { error: "a property needs a name" };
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
    type: "array", minItems: 1, maxItems: 32,
    description: "Patch front matter on an existing Markdown note with expected_etag. Each entry has key and value (text, a list of words or null to remove). Pass no content or other edits.",
    items: {
      type: "object", required: ["key", "value"], additionalProperties: false,
      properties: {
        key: { type: "string", minLength: 1, maxLength: 128 },
        value: { type: ["string", "array", "null"], items: { type: "string" } },
      },
    },
  },
  apply: patchProperties,
  mcp(path, expected_etag, changes) {
    return { name: "write", arguments: { action: "save", path, expected_etag,
      args: { properties: changes.map(([key, value]) => ({ key, value })) } } };
  },
});
