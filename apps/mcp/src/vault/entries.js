/**
 * Vault entries in the bucket: where they live, what a site is, who may use
 * one. The seal itself is `seal.js`.
 *
 * Every function takes the data key as the control plane opens it and the
 * workspace id the caller's grant resolved to. Nothing here decides who the
 * caller is; it is handed `userId` by code that already did.
 */

import { VAULT_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { VaultSealError, openPart, sealPart } from "./seal.js";
import { isSharedHost } from "./sharedHosts.js";

export { VAULT_PREFIX };

const ID = /^v[0-9a-f]{24}$/;
const MAX_ENTRIES = 500;
export const MAX_NAME = 80;
export const MAX_SITES = 5;
export const MAX_SECRET = 1024;

export function newEntryId() {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return `v${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

export function isEntryId(value) {
  return typeof value === "string" && ID.test(value);
}

export function entryKey(id) {
  if (!isEntryId(id)) throw new VaultSealError("bad id");
  return `${VAULT_PREFIX}${id}.json`;
}

/**
 * The host a typed site names, lower-cased, or null. "netflix.com",
 * "https://www.netflix.com/login" and "Netflix.com/" all name a host; an
 * address with credentials, a port, an IP or no dot does not.
 */
export function siteHost(raw) {
  if (typeof raw !== "string") return null;
  let text = raw.trim();
  if (text.length === 0 || text.length > 300) return null;
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) text = `https://${text}`;
  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password || url.port) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^[0-9.]+$/.test(host) || host.startsWith("[")) return null;
  return host;
}

const bare = (host) => (host.startsWith("www.") ? host.slice(4) : host);

/**
 * May an entry saved for `sites` fill a page at `origin`? The page must be
 * https, and its host the saved one or beneath it ("netflix.com" fills
 * "www.netflix.com" and "accounts.netflix.com", never "netflix.com.evil.io").
 *
 * "Beneath it" is unbounded when the saved site is one anyone can publish
 * under, so a login saved for `github.io` would be typed into anybody's page
 * there. Such a host fills on **itself** and never beneath it
 * (`sharedHosts.js`, the list the proxy step already pins keys against). A
 * real address under one, `my-app.github.io`, is one person's and keeps its
 * own subdomains.
 */
export function siteMatches(sites, origin) {
  let url;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  const page = bare(url.hostname.toLowerCase());
  return (Array.isArray(sites) ? sites : []).some((site) => {
    const saved = typeof site === "string" ? bare(site) : "";
    if (saved.length === 0) return false;
    return page === saved || (!isSharedHost(saved) && page.endsWith(`.${saved}`));
  });
}

/** Who may use a key, and how much of it: `access.js`. */
export { mayUse, maySee, actorMayUse, actorMaySee } from "./access.js";

async function readRecord(store, id) {
  return (await readVersioned(store, id))?.record ?? null;
}

async function readVersioned(store, id) {
  const object = await store.get(entryKey(id));
  if (!object) return null;
  let record;
  try {
    record = JSON.parse(await object.text());
  } catch {
    return null;
  }
  if (record?.format !== "context-vault-entry" || record.id !== id) return null;
  return { record, etag: typeof object.etag === "string" && object.etag.length > 0 ? object.etag : null };
}

/** One entry's meta, or null when it is missing or does not open. */
export async function readMeta(store, keys, workspaceId, id) {
  if (!isEntryId(id)) return null;
  const record = await readRecord(store, id);
  if (record === null) return null;
  try {
    return await openPart(keys, { workspaceId, entryId: id, part: "meta" }, record.meta);
  } catch {
    return null;
  }
}

/**
 * One entry's secret. Callers: the fill step (`fill.js`) and nothing that
 * returns to a model. Throws rather than answering null, so a caller cannot
 * mistake "did not open" for "empty password".
 */
export async function readSecret(store, keys, workspaceId, id) {
  const record = isEntryId(id) ? await readRecord(store, id) : null;
  if (record === null) throw new VaultSealError("not found");
  return openPart(keys, { workspaceId, entryId: id, part: "secret" }, record.secret);
}

/** Never pair old billing with a new secret during a concurrent edit. */
export async function checkedSecret(store, keys, workspaceId, id, accepts) {
  const record = isEntryId(id) ? await readRecord(store, id) : null;
  if (!record) return null;
  const meta = await openPart(keys, { workspaceId, entryId: id, part: "meta" }, record.meta);
  if (!accepts(meta)) return null;
  return openPart(keys, { workspaceId, entryId: id, part: "secret" }, record.secret);
}

/** Every entry's id and meta that opens here. Never opens a secret. */
export async function listMeta(store, keys, workspaceId, { requireComplete = false } = {}) {
  const found = [];
  let cursor;
  do {
    const page = await store.list({ prefix: VAULT_PREFIX, cursor, limit: 1000 });
    for (const object of page?.objects ?? []) {
      const match = /^(v[0-9a-f]{24})\.json$/.exec(object.key.slice(VAULT_PREFIX.length));
      if (match) found.push(match[1]);
      if (requireComplete && found.length > MAX_ENTRIES) throw new Error("Vault list incomplete");
      if (!requireComplete && found.length >= MAX_ENTRIES) break;
    }
    if (requireComplete && page?.truncated && found.length >= MAX_ENTRIES) throw new Error("Vault list incomplete");
    cursor = page?.truncated && found.length < MAX_ENTRIES ? page.cursor : undefined;
  } while (cursor);
  const metas = await Promise.all(found.map(async (id) => ({ id, meta: await readMeta(store, keys, workspaceId, id) })));
  if (requireComplete && metas.some(({ meta }) => meta === null)) throw new Error("Unreadable vault metadata");
  return metas.filter((entry) => entry.meta !== null);
}

/** Seal and write one entry. Control plane only (`apps/convex/functions/vault.ts`). */
export async function writeEntry(store, keys, workspaceId, { id, meta, secret }) {
  const record = {
    format: "context-vault-entry",
    version: 1,
    id,
    meta: await sealPart(keys, { workspaceId, entryId: id, part: "meta" }, meta),
    secret: await sealPart(keys, { workspaceId, entryId: id, part: "secret" }, secret),
  };
  await store.put(entryKey(id), JSON.stringify(record));
}

/** Rewrite one entry's meta and keep its sealed secret as it is. */
export async function writeMeta(store, keys, workspaceId, id, meta) {
  const record = await readRecord(store, id);
  if (record === null) throw new VaultSealError("not found");
  record.meta = await sealPart(keys, { workspaceId, entryId: id, part: "meta" }, meta);
  await store.put(entryKey(id), JSON.stringify(record));
}

/**
 * Change one entry's meta only if nobody else changed it first: reads the
 * entry fresh, asks `change` for the next meta (null changes nothing), and
 * writes it on condition of the version it read, trying again on a clash.
 * Answers `{ meta }` (the meta written, or null when `change` wrote nothing)
 * or `{ conflict: true }`. Storage without conditional writes is refused by
 * the caller, never written to blind here.
 */
export async function changeMeta(store, keys, workspaceId, id, change, { attempts = 3 } = {}) {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const read = await readVersioned(store, id);
    if (read === null || read.etag === null) return { conflict: true };
    let meta;
    try {
      meta = await openPart(keys, { workspaceId, entryId: id, part: "meta" }, read.record.meta);
    } catch {
      return { conflict: true };
    }
    const next = change(meta);
    if (next === null) return { meta: null };
    const record = { ...read.record, meta: await sealPart(keys, { workspaceId, entryId: id, part: "meta" }, next) };
    const written = await store.put(entryKey(id), JSON.stringify(record), { onlyIf: { etagMatches: read.etag } });
    if (written) return { meta: next };
  }
  return { conflict: true };
}

/**
 * Change one entry's meta and secret together, only if nobody else changed it
 * first: `change(meta, secret)` answers the next `{ meta, secret }` (null
 * changes nothing), written on condition of the version read and tried again
 * on a clash, so an edit racing Cut off or a use can never put an old list of
 * AIs back. Storage without conditional writes has nothing to condition on;
 * there it writes once, as every other vault change on such storage does.
 * Answers `{ written }` (what was written, or null) or `{ conflict: true }`.
 * Control plane only (`apps/convex/functions/vault.ts`).
 */
export async function changeEntry(store, keys, workspaceId, id, change, { attempts = 3 } = {}) {
  const conditional = store?.capabilities?.conditionalWrite !== false;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const read = await readVersioned(store, id);
    if (read === null || (conditional && read.etag === null)) return { conflict: true };
    let meta;
    let secret;
    try {
      meta = await openPart(keys, { workspaceId, entryId: id, part: "meta" }, read.record.meta);
      secret = await openPart(keys, { workspaceId, entryId: id, part: "secret" }, read.record.secret);
    } catch {
      return { conflict: true };
    }
    const next = change(meta, secret);
    if (next === null) return { written: null };
    const record = {
      ...read.record,
      meta: await sealPart(keys, { workspaceId, entryId: id, part: "meta" }, next.meta),
      secret: await sealPart(keys, { workspaceId, entryId: id, part: "secret" }, next.secret),
    };
    const options = conditional ? { onlyIf: { etagMatches: read.etag } } : {};
    if (await store.put(entryKey(id), JSON.stringify(record), options)) return { written: next };
    if (!conditional) return { conflict: true };
  }
  return { conflict: true };
}

export async function deleteEntry(store, id) {
  await store.delete(entryKey(id));
}
