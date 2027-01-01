/**
 * The control plane's tree, for the stub: `/gateway/tree/manifest` and
 * `/gateway/tree/facts`, answered from a store a test hands it.
 *
 * The real routes answer from Convex rows that a sweep copied out of the
 * bucket and every change re-checks (`apps/convex/functions/lib/nodes/`). The
 * gateway's listing tools now list only from those routes
 * (`src/tree/served.js`), so a suite that wants a listing must say which
 * bucket the workspace's tree was copied from: `serveTree(workspaceId, store)`,
 * or `serveTreesFrom(env)` for every workspace bound to one of `env`'s R2
 * bindings, read at request time so `env` may be filled in later.
 * A workspace with none answers `{ served: false }`, and the gateway says the
 * file list cannot be read just now.
 *
 * Read at request time, so a note a test writes is in the tree at once; the
 * real tree hears of a gateway write a second or so later. A logical-delete
 * marker (storage without conditional delete) is a deleted note, as the real
 * tree records it.
 *
 * What it does not reproduce, deliberately: the clearance filter. The real
 * route hands back only what the grant may see, and the gateway filters again
 * with its own engine; this sends every note key and leaves the narrowing to
 * the gateway, so a test of the gateway's own privacy filter still has
 * something to filter. `apps/convex/__tests__/nodes/gatewayClearance.test.ts`
 * and `gatewayFacts.test.ts` hold the real route to its clearance.
 *
 * The forwarding ledger and icon moves (`/gateway/tree/touch` with
 * `forwarding` or `icons`, `ask: "forwarding"`) are kept per workspace, in
 * memory, through the same `addForwarding` the control plane runs. The ledger
 * comes back whole, unfiltered, like the manifest: the gateway re-asks
 * `canSee` wherever a forwarded path lands, and `gatewayFacts.test.ts` holds
 * the real route to its filter. Icon moves are only recorded (`iconMoves`);
 * the real control plane writes the bucket's file behind them.
 *
 * Facts: a move's link candidates are every note (each counted as changed
 * since its links were read, which the real route also answers for a note it
 * has not parsed), so a rewrite reads every note it may rewrite; the chaos
 * score's facts are not kept (`chaos: null`); props are parsed from each
 * note's text with the same `propsOf` the real fill runs. A write's names
 * (`ask: "names"`) are what the source holds, unfiltered, and only for a
 * grant with `context:write`, as the workspace object answers them.
 */

import { propsOf } from "../../src/tree/props.js";
import { isLogicalDeleteMarker } from "../../src/store/logicalDelete.js";
import { addForwarding } from "../../src/forwarding.js";
import { PrivacyOverrides, parsePrivacyManifest, spliceRulesBlock } from "../../src/privacy/engine.js";

const NOT_SERVED = { served: false };

function plumbing(key) {
  return key.startsWith(".") || key.includes("/.");
}

async function allKeys(source, prefix = "") {
  const objects = [];
  let cursor;
  for (let pages = 0; pages < 1000; pages += 1) {
    const page = await source.list({ prefix, ...(cursor === undefined ? {} : { cursor }), limit: 1000 });
    for (const object of page.objects || []) objects.push(object);
    if (!page.truncated) return objects;
    cursor = page.cursor;
  }
  throw new Error("tree stub: listing did not end");
}

/**
 * A backend's object map (S3: `key → { body, etag, lastModified? }`) as a store, with the binding's root prefix (`strip`)
 * taken off every key the way the gateway's adapter takes it off.
 */
function mapSource(objects, strip = "") {
  const keyOf = (stored) => (stored.startsWith(strip) ? stored.slice(strip.length) : null);
  return {
    async list({ prefix = "" } = {}) {
      const found = [];
      for (const [stored, value] of objects) {
        const key = keyOf(stored);
        if (key === null || !key.startsWith(prefix)) continue;
        // A store without conditional delete deletes by leaving a marker;
        // the real tree hears of that delete and drops the row.
        if (isLogicalDeleteMarker(value.body)) continue;
        found.push({
          key,
          etag: value.etag ?? value.rev,
          size: value.body.length,
          uploaded: new Date(value.lastModified ?? "2026-08-01T10:00:00.000Z"),
        });
      }
      return { objects: found.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)), truncated: false };
    },
    async get(key) {
      const object = objects.get(`${strip}${key}`);
      return object && !isLogicalDeleteMarker(object.body) ? { etag: object.etag ?? object.rev, text: async () => object.body } : null;
    },
  };
}

/**
 * @param {(token: string) => Promise<object | null>} grantForAccessToken
 * @param {Map<string, object>} bindings workspaceId → its binding descriptor
 * @param {Map<string, {workspaceId: string, status: string}>} [gatewayJobs] queued jobs by ticket
 */
export function createTreeRoutes(grantForAccessToken, bindings, gatewayJobs = new Map()) {
  /** A running job's workspace, by its ticket, as `/gateway/privacy` takes a ticket. */
  const jobWorkspace = (ticket) => {
    const job = gatewayJobs.get(ticket);
    return job && job.status === "running" ? job.workspaceId : null;
  };
  /** workspaceId → the store its tree is copied from. */
  const sources = new Map();
  /** The worker `env`s whose R2 bindings every bound workspace's tree is copied from. */
  const envs = [];

  /** S3 backends (`s3Backend.mjs`) whose buckets every S3-bound workspace's tree is copied from. */
  const backends = [];

  function boundSource(workspaceId) {
    const binding = bindings.get(workspaceId);
    if (binding?.provider === "r2-binding") {
      for (const env of envs) {
        const bucket = env?.[binding.bindingName];
        if (bucket && typeof bucket.list === "function") return bucket;
      }
    }
    if (binding?.provider === "s3") {
      const backend = backends.find((candidate) => binding.endpoint === candidate.endpoint);
      if (backend) return mapSource(backend.bucketFor(binding.bucket), binding.rootPrefix ?? "");
    }
    return null;
  }
  /** Every request, for a test that counts them. */
  const requests = [];
  /** Requests being answered now: the reads they make are the tree's, not the gateway's. */
  let reading = 0;
  /** workspaceId → the forwarding ledger the control plane would hold. */
  const ledgers = new Map();
  /** Icon moves the gateway recorded, `{ workspaceId, from, to }`, oldest first. */
  const iconMoves = [];
  /** The member directory `addGrantees` resolves a handle through: a test adds the names it needs. */
  const knownHandles = new Map();

  function touch(body) {
    const workspaceId = typeof body?.workspaceId === "string" ? body.workspaceId : null;
    if (workspaceId === null) return { ok: true };
    if (Array.isArray(body.forwarding) && body.forwarding.length > 0) {
      const held = ledgers.get(workspaceId) ?? { version: 1, entries: [] };
      ledgers.set(workspaceId, addForwarding(held, body.forwarding, { now: Date.now() }));
    }
    for (const move of Array.isArray(body.icons) ? body.icons : []) iconMoves.push({ workspaceId, ...move });
    return { ok: true };
  }

  /** The workspace this token's grant reads, when it is the one named; else null. */
  async function reached(body) {
    const grant = await grantForAccessToken(body.accessToken);
    if (!grant || !grant.scopes?.includes("context:read")) return null;
    const expected = body.expectedWorkspaceId;
    const reaches =
      grant.workspaceId === expected || (grant.alsoMemberOf || []).some((entry) => entry.workspaceId === expected);
    return reaches ? expected : null;
  }

  async function sourceFor(body) {
    const expected = await reached(body);
    if (expected === null) return null;
    return sources.has(expected) ? sources.get(expected) : boundSource(expected);
  }

  async function manifest(body) {
    const source = await sourceFor(body);
    if (!source) return NOT_SERVED;
    const prefix = typeof body.folder === "string" && body.folder !== "" ? `${body.folder}/` : "";
    const entries = (await allKeys(source, prefix))
      .filter(({ key }) => !plumbing(key))
      .map((object) => ({
        path: object.key,
        ...(typeof object.etag === "string" ? { etag: object.etag } : {}),
        ...(Number.isFinite(object.size) ? { size: object.size } : {}),
        ...(object.uploaded instanceof Date ? { updatedAt: object.uploaded.valueOf() } : {}),
      }));
    return { served: true, entries, cursor: null };
  }

  async function facts(body) {
    if (typeof body.ticket === "string") {
      if (body.ask !== "forwarding" || body.accessToken !== undefined) return NOT_SERVED;
      const workspaceId = jobWorkspace(body.ticket);
      if (workspaceId === null || workspaceId !== body.expectedWorkspaceId) return NOT_SERVED;
      return { served: true, forwarding: ledgers.get(workspaceId)?.entries ?? [] };
    }
    // The ledger is held whether or not a tree is served here; the real route
    // also needs the tree's rules, to filter it, which this stub leaves to the gateway.
    if (body.ask === "forwarding") {
      const workspaceId = await reached(body);
      return workspaceId === null ? NOT_SERVED : { served: true, forwarding: ledgers.get(workspaceId)?.entries ?? [] };
    }
    const source = await sourceFor(body);
    if (!source) return NOT_SERVED;
    if (body.ask === "links") {
      const notes = (await allKeys(source)).map(({ key }) => key).filter((key) => key.endsWith(".md") && !plumbing(key));
      return { served: true, candidates: { pointing: [], unparsed: notes } };
    }
    if (body.ask === "chaos") return { served: true, chaos: null };
    if (body.ask === "props" && Array.isArray(body.paths)) {
      const props = [];
      for (const path of body.paths) {
        if (typeof path !== "string" || plumbing(path)) continue;
        const object = await source.get(path);
        if (!object) continue;
        const parsed = propsOf(await object.text());
        props.push({
          path,
          version: typeof object.etag === "string" ? object.etag : null,
          sealed: parsed === null,
          props: parsed === null ? null : JSON.stringify(parsed),
        });
      }
      return { served: true, props };
    }
    if (body.ask === "names") return await names(body, source);
    return NOT_SERVED;
  }

  async function names(body, source) {
    const grant = await grantForAccessToken(body.accessToken);
    if (!grant?.scopes?.includes("context:write")) return NOT_SERVED;
    const files = [];
    const folders = [];
    for (const path of Array.isArray(body.paths) ? body.paths : []) {
      if (typeof path !== "string" || path === "") continue;
      // A logical-delete marker is a deleted note, as the real tree records it.
      const object = await source.get(path);
      if (object && !isLogicalDeleteMarker(await object.text())) files.push(path);
      if ((await allKeys(source, `${path}/`)).some(({ key }) => !plumbing(key))) folders.push(path);
    }
    return { served: true, files, folders };
  }

  /*
    Access rules. The real control plane renders them from the tree's rows and sends them beside the binding
    (`privacy`), and `/gateway/privacy` changes one row. A test seeds them the way it always wrote them, as a
    `privacy.md` in the bucket it serves: that text is read here as the fixture's record, turned into the rules
    the binding carries, and a row change is written back into it. The gateway never reads the file itself.
  */
  /** workspaceId → `{ from, text }`: the rules text after a row change, and the bucket version it was made over. */
  const changed = new Map();
  const versions = new Map();
  const PRIVACY = "privacy.md";

  async function rulesText(workspaceId) {
    const source = sources.has(workspaceId) ? sources.get(workspaceId) : boundSource(workspaceId);
    const object = source ? await source.get(PRIVACY) : null;
    const etag = object?.etag ?? null;
    const held = changed.get(workspaceId);
    if (held && held.from === etag) return held.text;
    changed.delete(workspaceId);
    return object ? await object.text() : null;
  }

  async function parsedRules(workspaceId) {
    const text = await rulesText(workspaceId);
    if (text === null) return { text: null, rules: [], overrides: new PrivacyOverrides() };
    try {
      const parsed = parsePrivacyManifest(text);
      return { text, rules: parsed.rules, overrides: parsed.overrides };
    } catch {
      return { text, rules: [], overrides: new PrivacyOverrides() };
    }
  }

  /** The rules the binding carries for a workspace, as the control plane renders them. */
  async function rulesFor(workspaceId) {
    const { text, rules, overrides } = await parsedRules(workspaceId);
    const version = versions.get(workspaceId) ?? 1;
    return {
      etag: `rules-${version}-${text === null ? 0 : text.length}`,
      accessVersion: version,
      folders: rules.map((rule) => ({ prefix: rule.prefix, visibility: rule.vis })),
      notes: [...overrides.entries()].map(([path, visibility]) => ({ path, visibility })),
    };
  }

  /** workspaceId → path → who → `{kind, id, role}`: the people `addGrantees` added to a row's list. */
  const granted = new Map();
  /** The role the grant holds in the workspace it reaches, or null. */
  function roleIn(grant, workspaceId) {
    if (grant.workspaceId === workspaceId) return grant.role;
    return (grant.alsoMemberOf || []).find((entry) => entry.workspaceId === workspaceId)?.role ?? null;
  }

  /** `/gateway/privacy`: one row's base (`setAccess`), written back into the workspace's rules text. */
  async function privacy(body) {
    let workspaceId = null;
    let role = null;
    if (typeof body.ticket === "string") workspaceId = jobWorkspace(body.ticket);
    else {
      const grant = await grantForAccessToken(body.accessToken);
      if (grant?.scopes?.includes("context:write")) {
        workspaceId = await reached(body);
        role = workspaceId === null ? null : roleIn(grant, workspaceId);
      }
    }
    if (workspaceId === null || workspaceId !== body.expectedWorkspaceId) return { ok: false, code: "FORBIDDEN" };
    if (body.op === "addGrantees") return await addGrantees(body, workspaceId, role);
    if (body.op !== "setAccess") return { ok: false, code: "NOT_SUPPORTED" };
    const version = versions.get(workspaceId) ?? 1;
    if (Number.isFinite(body.expectedVersion) && body.expectedVersion !== version) return { ok: false, code: "CONFLICT" };
    const { rules, overrides } = await parsedRules(workspaceId);
    const path = String(body.path ?? "");
    const folder = body.kind === "folder" || rules.some((rule) => rule.prefix === path);
    const kept = rules.filter((rule) => rule.prefix !== path);
    if (folder) {
      if (body.base !== "inherit") kept.push({ prefix: path, vis: body.base });
    } else if (body.base === "inherit") overrides.delete(path);
    else overrides.set(path, body.base);
    const source = sources.has(workspaceId) ? sources.get(workspaceId) : boundSource(workspaceId);
    const object = source ? await source.get(PRIVACY) : null;
    const base = (await rulesText(workspaceId)) ?? "# Privacy\n\n<!-- BEGIN BRAIN PRIVACY RULES -->\n<!-- END BRAIN PRIVACY RULES -->\n";
    changed.set(workspaceId, { from: object?.etag ?? null, text: spliceRulesBlock(base, kept, overrides) });
    versions.set(workspaceId, version + 1);
    return { ok: true, version: version + 1, etag: (await rulesFor(workspaceId)).etag };
  }

  /**
   * `addGrantees` (`apps/convex/functions/lib/gatewayRoutes/privacySetAccess.ts`, `lib/nodes/addGrantees.ts`): owner
   * only (an editor is FORBIDDEN; a ticket or a lesser grant is refused bare, as the route refuses it). Each entry
   * names one `handle` (a name in `knownHandles`, the stub's member directory) or one `email` (well formed, lower-cased);
   * a name that resolves to nobody is GRANTEE_NOT_FOUND and nothing is held. The people join the list already there,
   * a person already listed takes the role named, the row's base is untouched, and the access version moves on.
   * The stub's rules carry bases only, as `setAccess` does, so the list is kept for a test to read (`granteesOf`).
   */
  async function addGrantees(body, workspaceId, role) {
    if (role === null) return { ok: false };
    if (role !== "owner") return role === "editor" ? { ok: false, code: "FORBIDDEN" } : { ok: false };
    const path = typeof body.path === "string" ? body.path : "";
    if (path === "" || path.length > 1_024) return { ok: false, code: "INVALID" };
    if (!Array.isArray(body.entries) || body.entries.length === 0 || body.entries.length > 100) return { ok: false, code: "INVALID" };
    const source = sources.has(workspaceId) ? sources.get(workspaceId) : boundSource(workspaceId);
    if (!source) return { ok: false, code: "NOT_FOUND" };
    const isNote = (await source.get(path)) !== null;
    if (!isNote && (await allKeys(source, `${path}/`)).length === 0) return { ok: false, code: "NOT_FOUND" };
    const additions = [];
    for (const entry of body.entries) {
      const named = [entry?.handle, entry?.email].filter((field) => typeof field === "string");
      if (named.length !== 1 || (entry.role !== "view" && entry.role !== "edit")) return { ok: false, code: "INVALID" };
      if (entry.handle !== undefined) {
        const who = knownHandles.get(entry.handle);
        if (!who) return { ok: false, code: "GRANTEE_NOT_FOUND" };
        additions.push({ ...who, role: entry.role });
      } else {
        const email = entry.email.trim().toLowerCase();
        if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || email.length > 1_024) return { ok: false, code: "GRANTEE_NOT_FOUND" };
        additions.push({ kind: "email", id: email, role: entry.role });
      }
    }
    if (!granted.has(workspaceId)) granted.set(workspaceId, new Map());
    const byPath = granted.get(workspaceId);
    if (!byPath.has(path)) byPath.set(path, new Map());
    const list = byPath.get(path);
    for (const grantee of additions) list.set(`${grantee.kind}:${grantee.id}`, grantee);
    const version = (versions.get(workspaceId) ?? 1) + 1;
    versions.set(workspaceId, version);
    return { ok: true, version };
  }

  const routes = {
    requests,
    /** handle → `{kind, id}`: the names `addGrantees` resolves, as the control plane's directory would. */
    knownHandles,
    /** The people `addGrantees` added to one row's list, in the order they were added: `{kind, id, role}`. */
    granteesOf(workspaceId, path) {
      return [...(granted.get(workspaceId)?.get(path)?.values() ?? [])];
    },
    rulesFor,
    iconMoves,
    /** The ledger the control plane holds for a workspace, oldest first. */
    ledgerOf: (workspaceId) => ledgers.get(workspaceId)?.entries ?? [],
    /** Moves recorded as `/gateway/tree/touch` records them, for a test's setup. */
    recordForwarding: (workspaceId, moves) => touch({ workspaceId, forwarding: moves }),
    get reading() {
      return reading;
    },
    serveTree(workspaceId, source) {
      sources.set(workspaceId, source);
    },
    /**
     * Every workspace bound to one of `env`'s R2 bindings, or to a bucket of
     * the S3 backend `s3`, has its tree copied from it. Read straight from
     * the backend's map, so the bucket's own request counters do not move.
     */
    serveTreesFrom(env, { s3 } = {}) {
      if (env) envs.push(env);
      if (s3) backends.push(s3);
    },
    /** The workspace answers `served: false`, as one the tree does not serve. */
    stopServing(workspaceId) {
      sources.set(workspaceId, null);
    },
    /** Back to serving from whatever it was served from before. */
    resumeServing(workspaceId) {
      sources.delete(workspaceId);
    },
    /** The answer for a tree route, or undefined for any other path. */
    async handle(path, body) {
      if (path === "/gateway/tree/touch") return touch(body);
      if (path === "/gateway/privacy") return await privacy(body);
      if (path !== "/gateway/tree/manifest" && path !== "/gateway/tree/facts") return undefined;
      requests.push({ path, body });
      reading += 1;
      try {
        return path === "/gateway/tree/manifest" ? await manifest(body) : await facts(body);
      } finally {
        reading -= 1;
      }
    },
  };
  /** What the stub hands a test: serving trees, and the small data held. */
  /** The notes a test keeps by name, for `objectHomes.mjs`: listed, read and written without counting as a request. */
  function ledgerOfNotes(workspaceId) {
    if (sources.has(workspaceId) && sources.get(workspaceId) === null) return null;
    const binding = bindings.get(workspaceId);
    const source = sources.get(workspaceId) ?? boundSource(workspaceId);
    if (!source) return null;
    const backend = binding?.provider === "s3" ? backends.find((candidate) => binding.endpoint === candidate.endpoint) : null;
    const map = backend?.bucketFor(binding.bucket) ?? null;
    const strip = binding?.rootPrefix ?? "";
    const bytesOf = (body) => (typeof body === "string" ? new TextEncoder().encode(body) : new Uint8Array(body));
    return {
      list: async () => (await allKeys(source)).map((object) => ({ key: object.key, etag: object.etag, uploaded: object.uploaded instanceof Date ? object.uploaded.valueOf() : undefined })),
      read: async (path) => (map !== null ? bytesOf(map.get(`${strip}${path}`).body) : new Uint8Array(await (await source.get(path)).arrayBuffer())),
      write: async (path, bytes) => {
        if (map === null) return (await source.put(path, bytes)).etag;
        const etag = `mirror-${(mirrored += 1)}`;
        map.set(`${strip}${path}`, { body: isText(path) ? new TextDecoder().decode(bytes) : bytes, etag, lastModified: new Date().toISOString() });
        return etag;
      },
      remove: async (path) => void (map !== null ? map.delete(`${strip}${path}`) : await source.delete(path)),
    };
  }
  let mirrored = 0;
  const isText = (path) => /\.(?:md|csv|json|txt|html)$/i.test(path);

  routes.controls = {
    ledgerOfNotes,
    rulesOf: rulesFor,
    knownHandles,
    granteesOf: routes.granteesOf,
    serveTree: routes.serveTree,
    serveTreesFrom: routes.serveTreesFrom,
    stopServing: routes.stopServing,
    resumeServing: routes.resumeServing,
    ledgerOf: routes.ledgerOf,
    recordForwarding: routes.recordForwarding,
    iconMoves,
  };
  return routes;
}
