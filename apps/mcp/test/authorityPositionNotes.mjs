// The ordinary notes that the gateway projects into organization positions.
export function authorityPositionNotes(positions) {
  const notes = new Map();
  let revision = 0;
  let seated = [];

  function setPositions(next) {
    notes.clear();
    seated = next.map((p) => ({ ...p, path: `organization/positions/${p.id}.md` }));
    const etag = `organization-${++revision}`;
    function note(key, fields) {
      const text = ["---", ...fields.map(([name, value]) => `${name}: ${JSON.stringify(value)}`), "---", ""].join("\n");
      notes.set(key, { etag, size: text.length, text: async () => text });
    }
    for (const position of next) {
      note(`organization/positions/${position.id}.md`, [
        ["kind", position.kind],
        ...(position.actor === null ? [] : [["actor", position.actor]]),
        ...(position.parent === null ? [] : [["reports_to", position.parent]]),
        ...(position.title === undefined ? [] : [["title", position.title]]),
      ]);
      for (const area of position.areas) {
        note(`areas/${area}/about.md`, [["position", position.id]]);
      }
    }
  }

  setPositions(positions);
  return {
    setPositions,
    /** The seats these notes describe, for a workspace object test's `registerOrgSource({ seats })`. */
    seats: () => seated,
    get: (key) => notes.get(key) ?? null,
    async treeManifest({ folder = "" } = {}) {
      const entries = [...notes.keys()]
        .filter((path) => folder === "" || path.startsWith(folder + "/"))
        .map((path) => ({ path }));
      return { served: true, entries, cursor: null };
    },
    async list({ prefix = "" } = {}) {
      const objects = [...notes]
        .filter(([key]) => key.startsWith(prefix))
        .map(([key, { etag, size }]) => ({ key, etag, size }));
      return { objects, truncated: false };
    },
  };
}

export const authorityNoteFolders = ["organization/positions", "areas"].map((prefix) => ({ prefix, visibility: "team" }));
