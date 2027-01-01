/**
 * Upload links: how an agent that holds a picture as a FILE puts it in a note.
 *
 * `write_note`'s `images` takes base64 or an https URL. Base64 means the model
 * reads the whole picture out as text, which a real screenshot makes too long
 * to send; a URL means the picture must already be public somewhere. An agent
 * with a shell (Claude Code, Codex) has the file on disk and can run `curl`, so
 * this is the third way, in three steps:
 *
 *  1. `write_note` with `upload: [{ name, sha256, bytes }]` mints one ticket per
 *     picture through the control plane (`/gateway/jobs/create`, kind
 *     `image_upload`) and answers with a `curl` line for each. Nothing is
 *     written.
 *  2. The agent runs the line: `PUT /api/image-upload` with the ticket in the
 *     `X-Upload-Ticket` header and the file as the body. This route hashes the
 *     body, spends the ticket for exactly that hash (`/gateway/jobs/open` with
 *     `contentSha256`), and stores the bytes in the opaque image store under
 *     the same content-hashed leaf an attached image gets.
 *  3. `write_note` with `images: [{ name, sha256 }]` embeds it, exactly as if
 *     the bytes had come in the call (`notes/uploadedImages.js`).
 *
 * **What the ticket is.** Not a credential to anything a person owns. It is
 * minted only by a live grant that can write the context (owner or editor,
 * `context:write`), and it opens that one context's bucket once, within ten
 * minutes, for exactly the bytes whose SHA-256 and length the agent declared,
 * while the grant is still live and the person can still write there. Somebody
 * who learns it can store the picture the agent was about to store, unseen and
 * unreferenced, and nothing else; with any other bytes the control plane opens
 * nothing and the ticket stays unspent. It travels in a header, never the URL,
 * so it is not in a log line or a referrer either. See
 * `docs/decisions/gateway-protocol/image-upload-links.md`.
 *
 * Nothing about the bytes is trusted until they are here: the type is sniffed
 * (SVG and HTML are refused, as on every way in), and the length and hash are
 * measured on what arrived.
 */

import { BOT_HOOK_PATH } from "../http/botHookUpload.js";
import { BOT_HELPER_PATH } from "../http/botHelperClaim.js";
import { IMAGE_PREFIX } from "../../../../packages/shared/src/storageLayout.cjs";
import { sniffImageType } from "../../../../packages/shared/src/remoteImage.cjs";
import { storeForOpenedBinding } from "../session.js";
import { createControlPlane } from "../controlPlane.js";
import { json } from "../http/responses.js";
import { ATTACHMENT_CONTENT_TYPE } from "../store/contentTypes.js";
import { imageRefFor } from "../tools/readImage.js";
import { attachPictureCompression, compressAndLog } from "./pictureCompression.js";
import { MAX_NOTE_PDF_BYTES, MAX_PDF_TEXT, isPdf, pdfFromData, pdfLeaf } from "./notePdfs.js";
import { MAX_IMAGES_PER_WRITE, MAX_UPLOADED_IMAGE_BYTES, SHA256_PATTERN, sha256Hex, uploadLinkLeaf } from "./uploadedImages.js";

export const IMAGE_UPLOAD_PATH = "/api/image-upload";

/** How long a ticket lasts: the control plane's `IMAGE_UPLOAD_TTL_MS`. Said in the answer, enforced there. */
const TICKET_MINUTES = 10;

const TICKET_PATTERN = /^[A-Za-z0-9_-]{16,256}$/;

/**
 * Give a session's store the one thing step 1 needs: a ticket minted with
 * that session's own token, for the workspace this store reaches. The token
 * stays here, off the store's enumerable fields and out of every tool.
 */
export function attachImageUploads(store, session, controlPlane, origin, env = null) {
  // And where a bot sends its webhook's header from its shell, the same kind of one-time command (`http/botHookUpload.js`).
  if (origin) Object.defineProperty(store, "botHookUrl", { value: `${origin}${BOT_HOOK_PATH}`, enumerable: false, configurable: true });
  // And where a bot claims its helper's config from its shell (`http/botHelperClaim.js`).
  if (origin) Object.defineProperty(store, "botHelperUrl", { value: `${origin}${BOT_HELPER_PATH}`, enumerable: false, configurable: true });
  // And the picture compressor, over the same request (`pictureCompression.js`).
  if (env) attachPictureCompression(store, env, { workspaceId: session?.workspaceId ?? null });
  if (typeof controlPlane?.createGatewayJob !== "function") return;
  Object.defineProperty(store, "mintImageUpload", {
    value: async ({ sha256, bytes }) => {
      const ticket = await controlPlane.createGatewayJob(session.accessToken, session.workspaceId, {
        kind: "image_upload",
        sha256,
        bytes,
      });
      return ticket === null ? null : { ticket, url: `${origin}${IMAGE_UPLOAD_PATH}` };
    },
    enumerable: false,
    writable: false,
    configurable: true,
  });
}

function fileNameOk(name) {
  return typeof name === "string" && name.trim() !== "" && name.length <= 200 && !/[\[\]|\r\n#'"\\]/.test(name);
}

/** Step 1: `write_note` with `upload`. Mints, answers with the commands, writes nothing. */
export async function toolImageUploadLinks(store, args) {
  const uploads = args.upload;
  const refuse = (text) => ({ content: [{ type: "text", text }], isError: true });
  if (!Array.isArray(uploads) || uploads.length === 0) return refuse("upload must be a list of { name, sha256, bytes }");
  if (uploads.length > MAX_IMAGES_PER_WRITE) return refuse(`at most ${MAX_IMAGES_PER_WRITE} upload links per write`);
  if (typeof store.mintImageUpload !== "function") return refuse("upload links are unavailable on this deployment");
  const names = new Set();
  for (const [index, upload] of uploads.entries()) {
    const label = `upload[${index}]`;
    if (!upload || typeof upload !== "object") return refuse(`${label} must be an object`);
    if (!fileNameOk(upload.name)) return refuse(`${label}: name must be the picture's file name, e.g. chart.png`);
    if (names.has(upload.name)) return refuse(`${label}: two uploads are named ${upload.name}`);
    names.add(upload.name);
    if (typeof upload.sha256 !== "string" || !SHA256_PATTERN.test(upload.sha256.toLowerCase())) {
      return refuse(`${label}: sha256 must be the file's SHA-256 in hex (sha256sum or shasum -a 256 prints it)`);
    }
    const most = /\.pdf$/i.test(upload.name.trim()) ? MAX_NOTE_PDF_BYTES : MAX_UPLOADED_IMAGE_BYTES;
    if (!Number.isInteger(upload.bytes) || upload.bytes < 1 || upload.bytes > most) {
      return refuse(`${label}: bytes must be the file's size, at most ${most}`);
    }
  }
  const lines = [];
  for (const upload of uploads) {
    const sha256 = upload.sha256.toLowerCase();
    const minted = await store.mintImageUpload({ sha256, bytes: upload.bytes });
    if (minted === null) return refuse("permission denied: this connection cannot add pictures to this workspace");
    lines.push(
      `${upload.name}:\n  curl -sS --fail-with-body -X PUT -H 'X-Upload-Ticket: ${minted.ticket}' ` +
        `--data-binary @'${upload.name.trim()}' ${minted.url}`,
    );
  }
  const embed = uploads.map((upload) => `{ name: "${upload.name.trim()}", sha256: "${upload.sha256.toLowerCase()}" }`);
  return {
    content: [
      {
        type: "text",
        text:
          `Nothing written yet. Run each command from the folder that holds the file (each works once, for ${TICKET_MINUTES} minutes, and only for the exact file you hashed):\n\n` +
          `${lines.join("\n")}\n\n` +
          "If the upload answers 415 because your tool can't send a file's raw bytes, send the same file as base64 text instead: replace --data-binary @'<file>' with --data-binary @- and pipe base64 < '<file>' into the command.\n\n" +
          `Then call write with path "${args.path}", your content embedding each picture by name (![[${uploads[0].name.trim()}]]) or linking a PDF by it ([the words](<name.pdf>)), ` +
          `and images: [${embed.join(", ")}].`,
      },
    ],
  };
}

/** An upload's body: a picture's room, and a PDF's only once the first bytes are one's, since this is read before the ticket is. */
const readUpload = (request) =>
  readCapped(request, MAX_PDF_TEXT, (head) => (/^(?:%PDF-|JVBERi|data:application\/pdf)/.test(new TextDecoder("latin1").decode(head.subarray(0, 32))) ? MAX_PDF_TEXT : Math.ceil(MAX_UPLOADED_IMAGE_BYTES / 3) * 4 + 128));

/** The body, or null past `max` bytes: counted as it arrives, never buffered past the ceiling. `maxFor` may lower it, told the first bytes. */
export async function readCapped(request, max, maxFor = null) {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) return null;
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (chunks.length === 0 && maxFor !== null) max = Math.min(max, maxFor(value));
    if (total > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

const BASE64_BODY = /^(?:data:(?:image\/[a-z0-9.+-]+|application\/pdf);base64,)?([A-Za-z0-9+/_-]+={0,2})$/;

/** The PDF inside a body sent as base64 text, or null. */
const pdfFromBody = (body) => (/^(?:data:|JVBERi)/.test(new TextDecoder("latin1").decode(body.subarray(0, 16))) ? (pdfFromData(new TextDecoder("latin1").decode(body))?.bytes ?? null) : null);

/** The picture inside a body sent as base64 text (a bare string or a `data:image/...;base64,` one), or null. */
export function decodeBase64Body(body) {
  if (body.byteLength < 16) return null;
  const text = new TextDecoder("latin1").decode(body).replace(/\s+/g, "");
  const match = BASE64_BODY.exec(text);
  if (match === null) return null;
  try {
    const binary = atob(match[1].replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) out[index] = binary.charCodeAt(index);
    return out;
  } catch {
    return null;
  }
}

/**
 * What a refused body looked like, so the sender can tell which way it went wrong (Poke, 2026-11-28: "the server is
 * either checking something other than what the error says, or the bytes are not arriving as sent"). Only its size
 * and the shape of its first bytes, never their text.
 */
export function describeBody(body) {
  const size = `${body.byteLength} bytes arrived`;
  const head = body.subarray(0, 16);
  // A PNG whose bytes were read as text and written back as UTF-8: 0x89 became EF BF BD, the replacement character.
  if (head[0] === 0xef && head[1] === 0xbf && head[2] === 0xbd) {
    return `${size}, starting with a text replacement character: your tool sent the file as text and changed its bytes. Send it as base64 instead: base64 < <file> | curl ... --data-binary @-`;
  }
  const start = new TextDecoder("latin1").decode(head).trimStart().toLowerCase();
  if (start.startsWith("<!doctype") || start.startsWith("<html") || start.startsWith("<?xml") || start.startsWith("<svg")) {
    return `${size}, and they are HTML or XML: what you saved is a web page or an SVG, not the picture. Save the image file itself.`;
  }
  if (start.startsWith("{") || start.startsWith("[")) return `${size}, and they are JSON, not the file. Send the file itself with --data-binary @<file>.`;
  if (start.startsWith("--")) return `${size}, and they are a multipart form. Send the bare file with --data-binary @<file>, not -F.`;
  const printable = head.every((byte) => byte === 0x09 || byte === 0x0a || byte === 0x0d || (byte >= 0x20 && byte < 0x7f));
  if (printable) return `${size}, and they are plain text, not a picture. Send the file itself, or the file as base64.`;
  const hex = Array.from(head.subarray(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join(" ");
  return `${size}, starting ${hex}, which is no picture type stored here (a PNG starts 89 50 4e 47).`;
}

/**
 * Step 2: `PUT /api/image-upload`. Every refusal before the ticket is spent
 * says only what is wrong with the request; every refusal after names no
 * workspace, key or provider text.
 */
export async function handleImageUpload(request, env, deps = {}) {
  if (request.method !== "PUT") return new Response(null, { status: 405, headers: { Allow: "PUT" } });
  // Box egress injects Authorization. Only fall back for older commands with no dedicated header.
  const ticket = request.headers.get("X-Upload-Ticket") ?? (/^Bearer (\S+)$/.exec(request.headers.get("authorization") || "")?.[1] ?? "");
  if (!TICKET_PATTERN.test(ticket)) return json({ error: `send the upload ticket as X-Upload-Ticket: <ticket>` }, 401);
  // Room for the picture sent as base64 text, which is a third longer than its bytes.
  const body = await readUpload(request);
  if (body === null) return json({ error: `the file is larger than a picture's ${MAX_UPLOADED_IMAGE_BYTES} bytes or a PDF's ${MAX_NOTE_PDF_BYTES}` }, 413);
  if (body.byteLength === 0) return json({ error: "the body is empty; send the file with --data-binary @file" }, 400);
  // A sandbox whose curl can't send raw bytes sends the file as base64 instead (Poke, 2026-11-28: a real PNG got 415
  // every time). The decoded bytes are what is sniffed, hashed and kept, so the ticket's hash is the file's either way.
  const bytes = sniffImageType(body) || isPdf(body) ? body : (pdfFromBody(body) ?? decodeBase64Body(body) ?? body);
  const pdf = isPdf(bytes) && bytes.byteLength <= MAX_NOTE_PDF_BYTES;
  if (!pdf && bytes.byteLength > MAX_UPLOADED_IMAGE_BYTES) return json({ error: `the picture is larger than ${MAX_UPLOADED_IMAGE_BYTES} bytes` }, 413);
  const type = pdf ? null : sniffImageType(bytes);
  if (!type && !pdf) return json({ error: `not a PNG, JPEG, GIF, WebP or HEIC image, or a PDF (SVG is never stored): ${describeBody(body)}` }, 415);
  const sha256 = await sha256Hex(bytes);
  if (type && imageRefFor(uploadLinkLeaf(sha256, type.extension))?.mimeType !== type.contentType) return json({ error: "could not name the picture" }, 415);

  const controlPlane = deps.controlPlane ?? createControlPlane(env);
  let opened;
  try {
    opened = await controlPlane.openGatewayJob(ticket, { contentSha256: sha256 });
  } catch {
    return json({ error: "uploads are unavailable right now; try again" }, 503);
  }
  // One answer for unknown, expired, spent, revoked and wrong-bytes alike.
  const refused = { error: "this ticket does not take this file: it expired, was used, or was minted for other bytes" };
  if (opened === null) return json(refused, 403);
  if (typeof opened.retryAfterMs === "number") return json({ error: "this ticket's upload is already under way" }, 409);
  const job = opened.job;
  if (job?.kind !== "image_upload" || job.imageSha256 !== sha256 || job.imageBytes !== bytes.byteLength) {
    await controlPlane.reportGatewayJob(ticket, { status: "failed", error: "upload did not match its ticket" }).catch(() => {});
    return json(refused, 403);
  }
  // Kept compressed, under the hash of the bytes the ticket was for: the name
  // `findUploadedImage` asks for, whatever the stored copy's type became.
  // A PDF is kept as it came (`notePdfs.js`).
  const picture = pdf ? { bytes, contentType: ATTACHMENT_CONTENT_TYPE } : await compressAndLog(env?.IMAGES, bytes, type, { workspaceId: job.workspaceId, grantId: job.grantId });
  const storedLeaf = pdf ? pdfLeaf(sha256) : uploadLinkLeaf(sha256, picture.extension);
  if (!pdf && imageRefFor(storedLeaf)?.mimeType !== picture.contentType) {
    await controlPlane.reportGatewayJob(ticket, { status: "failed", error: "could not name the picture" }).catch(() => {});
    return json({ error: "could not name the picture" }, 415);
  }
  try {
    const store = (deps.storeFor ?? storeForOpenedBinding)(opened, job.workspaceId, env);
    await store.put(IMAGE_PREFIX + storedLeaf, picture.bytes, { contentType: picture.contentType });
  } catch {
    console.error("image_upload.store_failed", { workspaceId: job.workspaceId, grantId: job.grantId });
    await controlPlane.reportGatewayJob(ticket, { status: "failed", error: "storage unavailable" }).catch(() => {});
    return json({ error: "the picture could not be stored; ask write with action upload for a new link" }, 502);
  }
  await controlPlane.reportGatewayJob(ticket, { status: "complete" }).catch(() => {});
  console.log("image_upload.stored", { workspaceId: job.workspaceId, grantId: job.grantId, bytes: picture.bytes.byteLength });
  return json({ stored: storedLeaf, sha256, bytes: bytes.byteLength, storedBytes: picture.bytes.byteLength }, 201);
}
