/** The in-memory bucket `links.test.mjs` stands its worker on, and the map of what is in it. */
export function memoryBucket() {
  const objects = new Map();
  let etagCounter = 0;
  const encoder = new TextEncoder();
  const bucket = {
    beforePut: null,
    async get(key) {
      if (!objects.has(key)) return null;
      const { bytes, etag } = objects.get(key);
      return {
        etag,
        text: async () => new TextDecoder().decode(bytes),
        arrayBuffer: async () => bytes.slice().buffer,
      };
    },
    async put(key, value, options = {}) {
      if (bucket.beforePut) {
        const hook = bucket.beforePut;
        if (hook.key === key) {
          bucket.beforePut = null;
          await hook.run();
        }
      }
      const current = objects.get(key);
      if (options?.onlyIf?.etagMatches && current?.etag !== options.onlyIf.etagMatches) return null;
      if (options?.onlyIf?.etagDoesNotMatch === "*" && current) return null;
      const bytes =
        typeof value === "string"
          ? encoder.encode(value)
          : value instanceof Uint8Array
            ? new Uint8Array(value)
            : new Uint8Array(value);
      const etag = `e${++etagCounter}`;
      objects.set(key, { bytes, etag });
      return { etag };
    },
    async delete(key) {
      objects.delete(key);
    },
    /*
      Flat, and deliberately: this is `test.mjs`'s stub, which is the one the
      whole gateway is proven against. A first draft of this file grew a
      `delimitedPrefixes` half that looked more like R2 and was wrong in the one
      way that matters — `listAllNoteKeys` came back holding only `index.md`,
      every move reported nothing to rewrite, and thirteen checks failed
      pointing at the feature rather than at the fixture.
    */
    async list({ prefix } = {}) {
      const listed = [...objects.keys()]
        .filter((key) => !prefix || key.startsWith(prefix))
        .sort()
        .map((key) => ({
          key,
          size: objects.get(key).bytes.length,
          uploaded: new Date(),
          etag: objects.get(key).etag,
        }));
      return { objects: listed, truncated: false };
    },
  };
  return { objects, bucket };
}
