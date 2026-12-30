// Read-only counterpart to the console's FolderListing and OpenNote contracts.
// Paths are resolved within this session. There is no network fallback.
export function localFiles(execute, workspaceId = "local") {
  const nodes = new Map();
  const rights = {
    visibility: "private",
    inherited: "private",
    exception: false,
    readOnly: true,
  };
  function check(id) {
    if (id !== workspaceId) throw new Error("Unknown local workspace");
  }
  function entry(node) {
    nodes.set(node.path, node);
    return {
      ...rights,
      kind: node.kind === "note" ? "file" : "folder",
      name: node.name,
      path: node.path,
    };
  }
  async function resolve(path) {
    if (!nodes.has(path)) {
      let parent;
      for (const part of path.split("/")) {
        const found = (await execute({ op: "list", parent })).find(
          (n) => n.name === part,
        );
        if (!found) return null;
        entry(found);
        parent = found.id;
      }
    }
    return nodes.get(path);
  }
  async function listFiles({ workspaceId: id, path = "" }) {
    check(id);
    const folder = path ? await resolve(path) : null;
    if (path && folder?.kind !== "folder")
      throw new Error("Folder unavailable");
    const children = await execute({ op: "list", parent: folder?.id });
    return {
      path,
      folderDefault: "private",
      entries: children.map(entry),
      truncated: false,
      manifestUsable: false,
    };
  }
  async function readNote({ workspaceId: id, path }) {
    check(id);
    const node = await resolve(path);
    if (node?.kind !== "note") return null;
    const result = await execute({ op: "read", id: node.id });
    if (result.node.path !== path || result.node.id !== node.id)
      throw new Error("The note moved. Reload the folder.");
    const etag = node.id + "-" + result.node.version;
    return {
      ...rights,
      path,
      noteId: node.id,
      text: result.markdown,
      etag,
      rawEtag: etag,
    };
  }
  async function readNotes({ workspaceId: id, paths }) {
    check(id);
    const results = [];
    for (const path of paths) {
      const note = await readNote({ workspaceId: id, path });
      results.push(
        note
          ? { path, outcome: "read", note }
          : {
              path,
              outcome: "error",
              code: "FILE_NOT_FOUND",
              message: "Note unavailable",
            },
      );
    }
    return { results };
  }
  async function search({ workspaceId: id, text, properties }) {
    check(id);
    return (await execute({ op: "query", text, properties })).map(entry);
  }
  return {
    listFiles,
    readNote,
    readNotes,
    search,
    resolve,
    invalidate: () => nodes.clear(),
  };
}
