// Exact content reads are distinct from listing a folder's generated table.
// The host supplies the signed-in transport and interprets gateway handoffs.
import { isNotePath, takesExactOverride } from "../shared/src/fileKinds.cjs";
import { normalizePath } from "../shared/src/texContract/notePath.cjs";

function pathOf(value) {
  if (typeof value !== "string" || value.length > 1024 || !normalizePath(value)) {
    throw new TypeError("Expected a note path");
  }
  return value;
}

function single({ path, peek = false, background = false }) {
  if (typeof peek !== "boolean" || typeof background !== "boolean" || (peek && background)) {
    throw new TypeError("Choose one read mode.");
  }
  return { path: pathOf(path), ...(peek ? { peek } : {}), ...(background ? { background } : {}) };
}

function batch({ paths, plain = false }) {
  if (!Array.isArray(paths) || !paths.length || paths.length > 50 || typeof plain !== "boolean") {
    throw new TypeError("Expected one to fifty paths");
  }
  return { paths: Array.from(paths, pathOf), ...(plain ? { plain } : {}) };
}

// MCP fetch ids can also name other workspaces, sections and tools. Only
// plain Markdown addresses are equivalent on both transports.
function markdown(path) {
  if (normalizePath(path) !== path || !isNotePath(path) || !takesExactOverride(path) || /^@|[:#]/.test(path)) {
    throw new TypeError("Expected a local Markdown note");
  }
  return path;
}

export const readNote = Object.freeze({
  id: "notes.read", path: "/files/read",
  agent: { family: "fetch", name: "note", tool: "read_note" },
  request: single,
  call: (send, input) => send(readNote.path, single(input)),
  mcp(input) {
    const { path, peek, background } = single(input);
    if (peek || background) throw new TypeError("Read modes are app-only");
    return { name: "fetch", arguments: { id: markdown(path) } };
  },
});

export const readNotes = Object.freeze({
  id: "notes.readMany", path: "/files/read-many",
  agent: { family: "fetch", name: "notes", tool: "read_notes" },
  request: batch,
  call: (send, input) => send(readNotes.path, batch(input)),
  mcp(input) {
    const { paths, plain } = batch(input);
    if (plain) throw new TypeError("Read modes are app-only");
    return { name: "fetch", arguments: { id: "notes:", args: { paths: paths.map(markdown) } } };
  },
});
