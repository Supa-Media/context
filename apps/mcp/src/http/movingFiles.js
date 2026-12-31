/**
 * The bytes of a workspace's files on their way between its bucket and its owner's Mac
 * (`docs/decisions/storage-and-credentials/hosting-moves.md`). `hostingMove.js` orders the steps and the workspace
 * object says which file is whose (`workspaceStore/hostingFiles.js`); this opens the bucket and moves the bytes, a
 * bounded piece a call, so a move that stops carries on from the last whole piece. Every file is checked by the
 * SHA-256 of its own bytes before it is put anywhere it could be read.
 *
 * The bucket is opened with the owner's own grant for one step and never kept. While a Mac holds the notes the control
 * plane answers only that Mac, which names itself (`movingBackFrom`).
 */
import { managedEncryptionForStore, storeForBinding } from "../store/factory.js";
import { ATTACHMENTS, attachmentName, FILES, LARGEST_FILE } from "../workspaceStore/hostingFiles.js";

/** One piece of a file, before base64. */
export const PIECE = 4 * 1024 * 1024;
/** Pieces of a file still arriving. Swept when the move is done. */
const ARRIVING = ".context/moves/";
const HASH = /^[a-f0-9]{64}$/;
/** What a picture in a note is served as; anything else is a download, whatever it calls itself. */
const PICTURES = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", heic: "image/heic", heif: "image/heif", mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", m4a: "audio/mp4" };
const typeOf = (name) => PICTURES[/\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase()] ?? "application/octet-stream";

const refuse = (code) => ({ ok: false, code });

async function sha256(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function encode(bytes) {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}

function decode(data) {
  if (typeof data !== "string" || data.length > Math.ceil(PIECE / 3) * 4) return null;
  try {
    return Uint8Array.from(atob(data), (letter) => letter.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The workspace's bucket and nothing else: no id layer, no object. Its files, and the pieces of one arriving. `null` when the control plane opens none. */
export async function openBucket(env, session, controlPlane, workspace, movingBackFrom = null) {
  const opened = await controlPlane.getStorageBinding(session.accessToken, workspace, undefined, { movingBackFrom });
  const binding = opened?.binding;
  if (!binding || binding.status !== "active" || binding.workspaceId !== workspace) return null;
  const options = { managedEncryption: managedEncryptionForStore(opened, binding) };
  // Pieces still arriving are nobody's file: they are deleted for good, not marked deleted as a file is.
  return { files: storeForBinding(binding, env, options), pieces: storeForBinding(binding, env, { ...options, rawObjects: true }) };
}

async function listing(store, prefix) {
  const found = [];
  let cursor;
  do {
    const page = await store.list({ prefix, cursor, limit: 1000 });
    found.push(...page.objects);
    if (page.cursor !== undefined && page.cursor === cursor) throw new Error("a listing made no progress");
    cursor = page.truncated === false ? undefined : page.cursor;
  } while (cursor);
  return found;
}

/** Every file in the bucket by its version, for the object to match with its rows. Names of notes are not in it. */
export async function lookIn({ files: store }) {
  const [files, attachments] = [await listing(store, FILES), await listing(store, ATTACHMENTS)];
  return {
    files: files.map(({ key, etag, size }) => [key, etag, size]),
    attachments: attachments.map(({ key, etag, size }) => [key.slice(ATTACHMENTS.length), etag, size]).filter(([name]) => name !== ""),
  };
}

export const sameBucket = (one, two) => {
  const lines = ({ files, attachments }) => JSON.stringify([files, attachments].map((list) => list.map(([key, etag]) => `${key}\n${etag}`).sort()));
  return lines(one) === lines(two);
};

/** One piece of one file, for the Mac. It asked for a version, and a file that changed meanwhile is said to have. */
export async function readFile({ files: store }, step, { id, attachment, etag, at }) {
  if (typeof etag !== "string" || !Number.isSafeInteger(at) || at < 0 || (id === undefined) === (attachment === undefined)) return refuse("BAD_CALL");
  if (attachment !== undefined && !attachmentName(attachment)) return refuse("BAD_CALL");
  const where = attachment === undefined ? await step({ action: "fileKey", id }) : { ok: true, key: `${ATTACHMENTS}${attachment}` };
  if (where.ok !== true) return where;
  const found = await store.get(where.key);
  if (found === null) return refuse("NOT_FOUND");
  if (found.etag !== etag) return refuse("CHANGED");
  const bytes = new Uint8Array(await found.arrayBuffer());
  if (bytes.length > LARGEST_FILE) return refuse("TOO_LARGE");
  if (at > bytes.length) return refuse("BAD_CALL");
  return { ok: true, etag, size: bytes.length, hash: await sha256(bytes), at, data: encode(bytes.subarray(at, at + PIECE)) };
}

/** How much of a file is here already, in whole pieces from its start. */
async function staged(pieces, hash) {
  const held = new Set((await listing(pieces, `${ARRIVING}${hash}/`)).map(({ key }) => key.slice(key.lastIndexOf("/") + 1)));
  let count = 0;
  while (held.has(String(count))) count += 1;
  return count;
}

async function assembled(pieces, hash, size) {
  const whole = new Uint8Array(size);
  let at = 0;
  for (let n = 0; at < size; n += 1) {
    const piece = await pieces.get(`${ARRIVING}${hash}/${n}`);
    const bytes = piece === null ? null : new Uint8Array(await piece.arrayBuffer());
    if (bytes === null || bytes.length !== Math.min(PIECE, size - at)) return null;
    whole.set(bytes, at);
    at += bytes.length;
  }
  return whole;
}

export async function sweep({ pieces }, hash = null) {
  const prefix = hash === null ? ARRIVING : `${ARRIVING}${hash}/`;
  for (const { key } of await listing(pieces, prefix)) await pieces.delete(key);
}

/**
 * One piece of a file the Mac made or changed. Answers how much is here (`have`), and the file's new version once it
 * is whole, checked, in its place and in the tree. A piece with nothing in it only asks.
 */
export async function takeFile(bucket, step, server, body) {
  const { files: store, pieces } = bucket;
  const { id, path, attachment, hash, size, at } = body;
  const bytes = decode(body.data);
  if (!HASH.test(hash ?? "") || !Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(at) || at < 0 || bytes === null) return refuse("BAD_CALL");
  if (size > LARGEST_FILE) return refuse("TOO_LARGE");
  if ((id === undefined) === (attachment === undefined) || (attachment !== undefined && !attachmentName(attachment))) return refuse("BAD_CALL");
  const slot = await step({ action: "fileSlot", server, ...(attachment === undefined ? { id, path } : {}) });
  if (slot.ok !== true) return slot;
  const key = attachment === undefined ? slot.key : `${ATTACHMENTS}${attachment}`;

  let whole = null;
  if (at === 0 && bytes.length === size) whole = bytes;
  else {
    if (bytes.length > 0) {
      if (at % PIECE !== 0 || bytes.length !== Math.min(PIECE, size - at)) return refuse("BAD_CALL");
      await pieces.put(`${ARRIVING}${hash}/${at / PIECE}`, bytes, { contentType: "application/octet-stream" });
    }
    const have = Math.min(size, (await staged(pieces, hash)) * PIECE);
    if (have < size) return { ok: true, have };
    whole = await assembled(pieces, hash, size);
  }
  if (whole === null || (await sha256(whole)) !== hash) {
    // Nothing that came broken is kept, so the next try starts clean.
    await sweep(bucket, hash);
    return refuse("DAMAGED");
  }
  const put = await store.put(key, whole, { contentType: typeOf(attachment ?? key) });
  if (attachment === undefined) {
    const filed = await step({ action: "fileFiled", server, id, path, key, etag: put.etag, size, placed: body.placed === true });
    if (filed.ok !== true) {
      // Bytes with no row are nobody's file.
      if (slot.made === true) await store.delete(key);
      return filed;
    }
  }
  if (size > PIECE) await sweep(bucket, hash);
  return { ok: true, have: size, etag: put.etag };
}

/**
 * The bucket's backup copy of the notes the Mac just brought up to date in the object, from the object's own bytes.
 * While a Mac holds a workspace no binding opens, so the ordinary copy written behind a save has nowhere to go.
 */
export async function backUp(bucket, step, ids) {
  if (bucket === null) return false;
  let left = ids;
  while (left.length > 0) {
    const { ok, notes = [] } = await step({ action: "read", ids: left });
    if (ok !== true || notes.length === 0) return false;
    await Promise.all(notes.filter(({ text }) => typeof text === "string").map(({ id, text }) =>
      bucket.files.put(`notes/${id}.md`, text, { contentType: "text/markdown; charset=utf-8" })));
    left = left.slice(notes.length);
  }
  return true;
}
