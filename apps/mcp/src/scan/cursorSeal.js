/**
 * The splice scan's place in one workspace's notes, sealed so it can travel through the control plane unread.
 *
 * A listing's cursor can carry a key, and a key names a note. The control plane holds the next page's cursor between
 * calls but must learn nothing from it (Reviewer, 2026-12-02: no ids leave the gateway), so the gateway hands it out
 * sealed with AES-GCM under a key derived from its own secret, bound to the workspace: a cursor sealed for one
 * workspace does not open for another.
 */

import { decodeBase64, encodeBase64 } from "../crypto/bytes.js";

const INFO = new TextEncoder().encode("context spliced scan cursor v1");

async function keyFor(secret) {
  if (typeof secret !== "string" || secret === "") throw new Error("SCAN_FAILED");
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "HKDF", false, ["deriveKey"]);
  return await crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const toUrl = (bytes) => encodeBase64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** Seal `cursor` for `workspaceId`. */
export async function sealCursor(secret, workspaceId, cursor) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: new TextEncoder().encode(workspaceId) },
      await keyFor(secret),
      new TextEncoder().encode(cursor),
    ),
  );
  const out = new Uint8Array(iv.length + sealed.length);
  out.set(iv);
  out.set(sealed, iv.length);
  return toUrl(out);
}

/** Open a cursor sealed for `workspaceId`, or `null` when it was not (another workspace's, altered, or not one). */
export async function openCursor(secret, workspaceId, sealed) {
  if (typeof sealed !== "string" || sealed.length < 20 || sealed.length > 4096 || !/^[A-Za-z0-9_-]+$/.test(sealed)) return null;
  try {
    const bytes = decodeBase64(sealed);
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.slice(0, 12), additionalData: new TextEncoder().encode(workspaceId) },
      await keyFor(secret),
      bytes.slice(12),
    );
    return new TextDecoder().decode(plain);
  } catch {
    return null;
  }
}
