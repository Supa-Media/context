/**
 * One workspace's note bodies, for the splice scan, with no way to write.
 *
 * Not the request store. That stack writes on a read: in a workspace whose notes moved to its object and are not all
 * copied in yet, a `get` copies the note across and swallows a refused write, so a scan wrapped in "throw on put"
 * would both write and undercount (Reviewer, 2026-12-02, `store/workspaceRouting.js`). This reads from exactly one
 * place, below every layer that writes:
 *
 * - the workspace object's own bodies, once its notes live only there (`object`) and are all copied in;
 * - otherwise the workspace's bucket, the bare adapter, where every save has been written behind. A body sealed with
 *   the managed key is opened here, in memory, with that workspace's key.
 *
 * What it hands back is an allowlist: `page` and nothing else. No `put`, `delete`, `copy` or `list` of the underlying
 * store is reachable through it.
 */

import { isNotePath } from "../../../../packages/shared/src/fileKinds.cjs";
import { storeForBinding } from "../store/factory.js";
import { ManagedCipher, isManagedEnvelope } from "../store/managedEncryption.js";
import { workspaceClient } from "../workspaceStore/api.js";

/** Keys one page lists. Each is read, so this bounds a call's reads too. */
export const SCAN_PAGE_KEYS = 200;

/** A key that can hold a note's Markdown: never editing history, never a file, never a marker. */
function noteKey(key) {
  return typeof key === "string" && isNotePath(key) && !key.startsWith(".") && !key.startsWith("files/") && !key.includes("/.");
}

/**
 * Read from the object only once it is the notes' home and every note is copied in. A `dual` workspace is still
 * written to its bucket first, so the bucket is the complete copy there (Reviewer, 2026-12-02).
 */
function objectHome(binding) {
  return binding.notesHome === "object" && typeof binding.notesBackfilledAt === "number";
}

/**
 * @param {{workspaceId: string, binding: object, managedEncryption: {current: string, keys: Record<string,string>}|null}} opened
 * @param {object} env
 * @param {{buildStore?: typeof storeForBinding, objectBodies?: (env: object, workspaceId: string) => object|null}} [deps]
 */
export function readOnlyNotes(opened, env, deps = {}) {
  const { workspaceId, binding, managedEncryption } = opened;
  const inObject = objectHome(binding);
  const source = inObject
    ? (deps.objectBodies ?? ((e, id) => workspaceClient(e, id)?.bodies ?? null))(env, workspaceId)
    : (deps.buildStore ?? storeForBinding)(binding, undefined, { sealedObjects: true });
  if (!source || typeof source.list !== "function" || typeof source.get !== "function") throw new Error("UNAVAILABLE");
  const cipher = !inObject && managedEncryption ? new ManagedCipher(workspaceId, managedEncryption) : null;
  const list = source.list.bind(source);
  const get = source.get.bind(source);

  async function textOf(key) {
    const object = await get(key);
    if (!object) return null;
    let bytes = new Uint8Array(await object.arrayBuffer());
    if (isManagedEnvelope(bytes)) {
      // A body sealed with no key to open it would go uncounted; the workspace counts as failed instead.
      if (cipher === null) throw new Error("UNAVAILABLE");
      bytes = await cipher.open(bytes);
    }
    return new TextDecoder().decode(bytes);
  }

  return Object.freeze({
    /** One page of note texts from `cursor`, and the next cursor, or `null` at the end. */
    async page(cursor) {
      // Notes only, so history, markers and files never take a page's places.
      const listed = await list({ prefix: "notes/", ...(cursor ? { cursor } : {}), limit: SCAN_PAGE_KEYS });
      const keys = (Array.isArray(listed?.objects) ? listed.objects : []).map((entry) => entry?.key).filter(noteKey);
      const texts = [];
      for (const key of keys) {
        const text = await textOf(key);
        if (text !== null) texts.push(text);
      }
      const next = listed?.truncated === true && typeof listed.cursor === "string" && listed.cursor !== "" ? listed.cursor : null;
      return { texts, next };
    },
  });
}
