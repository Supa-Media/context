import { isNotePath } from "@context/shared/src/fileKinds.cjs";
import { normalizePath } from "@context/shared/src/texContract/notePath.cjs";
import { propertyEdit } from "./propertyEdit.js";

// One client belongs to one signed-in grant in one workspace. Never cache a
// completed response. A subsequent request must check visibility again.
const MAX_READS = 8;
const MAX_WRITES = 2;
const copy = value => JSON.parse(JSON.stringify(value));
function options(value, allowed) {
  if (!value || typeof value !== "object" || ![null, Object.prototype].includes(Object.getPrototypeOf(value)) ||
      Object.keys(value).some(k => k === "folder" || (allowed && !allowed.includes(k)))) {
    throw new TypeError("Expected query options");
  }
  return value;
}

export function dataClient(queryNotes, send, { save, app } = {}) {
  const reads = new Map();
  const writes = new Map();
  const listeners = new Set();
  let generation = 0;
  let active = 0;
  let batchActive = false;
  let revision = 0;
  let delta;

  function invalidate(event) {
    if (event?.type === "invalidate") {
      revision++;
      delta = undefined;
    }
    generation++;
    reads.clear();
    // Outstanding requests still count towards the cap until they settle.
    if (event) emit(event);
  }

  function emit(event) {
    for (const notify of [...listeners]) {
      try { notify(copy(event)); } catch { /* A broken view cannot undo a completed save. */ }
    }
  }

  // The host passes only its workspace's authorized tree changes. Reject
  // earlier reads immediately. Group synchronous notices without polling
  // or dropping reads started after the final notice.
  function changed(paths) {
    invalidate();
    if (!delta) {
      const batch = delta = { paths: new Set() };
      Promise.resolve().then(() => {
        if (delta !== batch) return;
        delta = undefined;
        emit({ type: "change", paths: batch.paths && [...batch.paths] });
      });
    }
    if (!delta.paths) return;
    if (!Array.isArray(paths) || paths.length > 100) {
      delta.paths = null;
      return;
    }
    for (const path of paths) {
      if (typeof path !== "string" || !path || path.length > 1024 || delta.paths.add(path).size > 100) {
        delta.paths = null;
        return;
      }
    }
  }

  // Validate the complete batch and reserve capacity before the first send.
  // Keys include the canonical filters, projection, folder and cursor.
  async function queryMany(inputs) {
    if (!Array.isArray(inputs) || inputs.length < 1 || inputs.length > MAX_READS) throw new TypeError("Expected 1 to 8 queries");
    const keys = Array.from(inputs, input => JSON.stringify(queryNotes.request(app ? { ...input, app } : input)));
    const needed = new Set(keys.filter(k => !reads.has(k)));
    if (active + needed.size > MAX_READS) throw new Error("query_busy");
    const started = generation;
    for (const key of needed) {
      active++;
      // Register all keys before calling the host. It may synchronously reset
      // its grant, invalidating the rest of this batch during the first send.
      const pending = Promise.resolve().then(() => {
        if (generation !== started) throw new Error("query_invalidated");
        const { folder, query } = JSON.parse(key);
        return queryNotes.call(send, { ...query, folder });
      }).finally(() => {
        active--;
        if (reads.get(key) === pending) reads.delete(key);
      });
      reads.set(key, pending);
    }
    const pages = await Promise.all(keys.map(key => reads.get(key)));
    if (generation !== started) throw new Error("query_invalidated");
    return pages.map(copy);
  }

  async function references({ path, folders, limit }) {
    if (typeof path !== "string" || !Array.isArray(folders) || !folders.length || folders.length > MAX_READS) {
      throw new TypeError("Expected a note and 1 to 8 folders");
    }
    const names = Array.from(folders, folder => queryNotes.request({ folder }).folder);
    if (new Set(names).size !== names.length) throw new TypeError("Query each folder once");
    const pages = await queryMany(names.map(folder => ({ folder, linksTo: path, limit, select: [] })));
    return names.map((folder, i) => ({ folder, page: pages[i] }));
  }

  function view(definition) {
    if (!definition || typeof definition !== "object" || Object.keys(definition).some(k => k !== "folder" && k !== "query")) {
      throw new TypeError("Expected a folder and query");
    }
    const { folder, query } = definition;
    if (options(query).cursor !== undefined) throw new TypeError("A saved view cannot contain a cursor");
    const snapshot = JSON.stringify(queryNotes.request({ ...query, folder }));
    return {
      toJSON: () => JSON.parse(snapshot),
      query: cursor => table(folder).query({ ...JSON.parse(snapshot).query, cursor }),
    };
  }

  function table(folder) {
    async function query(input = {}) {
      const [page] = await queryMany([{ ...options(input), folder }]);
      return page;
    }
    async function aggregate(spec, filter = {}) {
      if (spec === undefined) throw new TypeError("Expected an aggregate");
      return (await query({ ...options(filter, ["where", "linksTo"]), aggregate: spec })).aggregate;
    }
    return { query, view: (query = {}) => view({ folder, query }), aggregate, count: filter => aggregate({ op: "count" }, filter) };
  }

  // A patch changes 1–32 fields of one note atomically. A refusal or lost
  // receipt is never retried. Another edit must supply its own read version.
  function prepare({ path, etag, changes }) {
    if (typeof save !== "function") throw new Error("A signed-in save transport is required");
    if (typeof path !== "string" || normalizePath(path) !== path || !isNotePath(path) || path.startsWith("@") ||
        typeof etag !== "string" || !etag.trim()) throw new TypeError("Expected a note path and full etag");
    const request = propertyEdit.mcp(path, etag, changes);
    const draft = propertyEdit.apply("", changes);
    if (draft.error) throw new TypeError(draft.error);
    return { path, key: JSON.stringify(request) };
  }

  async function commit({ key }, started) {
    if (started !== revision) throw new Error("patch_invalidated");
    let unchanged = false;
    try {
      const reply = await save(JSON.parse(key));
      if (reply?.isError || !Array.isArray(reply?.content) || !reply.content.length) {
        throw new Error("property_save_failed", { cause: reply });
      }
      unchanged = reply.structuredContent?.unchanged === true;
      return reply;
    } finally {
      // Even a lost receipt can mean a write landed. Drop older reads.
      if (!unchanged) invalidate();
    }
  }

  async function patch(edit) {
    const { key, path } = prepare(edit);
    const current = writes.get(path);
    if (current?.key === key && current.started === revision) return copy(await current.pending);
    if (batchActive || current || writes.size >= MAX_WRITES) throw new Error("patch_busy");
    const started = revision;
    const pending = Promise.resolve().then(() => commit({ key }, started)).then(reply => {
      if (started === revision && reply.structuredContent?.unchanged !== true) invalidate({ type: "patch", path });
      return reply;
    }).finally(() => writes.delete(path));
    writes.set(path, { key, pending, started });
    return copy(await pending);
  }

  // Independent commits, one receipt per input. Reserve both slots during
  // a batch so queued edits cannot accumulate behind another caller.
  async function patchMany(edits) {
    if (!Array.isArray(edits) || edits.length < 1 || edits.length > 8) throw new TypeError("Expected 1 to 8 patches");
    if (batchActive || writes.size) throw new Error("patch_busy");
    const items = Array.from(edits, prepare);
    if (new Set(items.map(item => item.path)).size !== items.length) throw new TypeError("Patch each note once");
    const started = revision;
    const receipts = [];
    batchActive = true;
    try {
      for (let i = 0; i < items.length; i += MAX_WRITES) {
        const pair = items.slice(i, i + MAX_WRITES);
        receipts.push(...await Promise.allSettled(pair.map(item => commit(item, started))));
      }
    } finally {
      batchActive = false;
    }
    const paths = items.filter((_, i) => receipts[i].status === "fulfilled" && receipts[i].value.structuredContent?.unchanged !== true).map(item => item.path);
    if (paths.length && started === revision) invalidate({ type: "batch", paths });
    return receipts;
  }

  return {
    table, view, queryMany, references, patch, patchMany, changed,
    invalidate: () => invalidate({ type: "invalidate" }),
    subscribe(listener) {
      if (typeof listener !== "function") throw new TypeError("Expected a listener");
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}
