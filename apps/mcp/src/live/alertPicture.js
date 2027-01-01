/** The phone has no sign-in here. Its sealed key names one picture and one reader, whose access is judged again. */
import { fromBase64Url, toBase64Url } from "../encryption/primitives.js";
import { storeForOpenedBinding } from "../session.js";
import { getWithLegacyFallback } from "../storageLayout.js";
import { openedFromObject } from "../store/objectBinding.js";
import { imageRefFor } from "../tools/readImage.js";
import { workspaceClient } from "../workspaceStore/api.js";

export const ALERT_PICTURE_PATH = "/api/alert-picture";
export const KEY_MS = 15 * 60 * 1000;
export const MAX_PICTURE_BYTES = 2_000_000;

const MAX_KEY = 1_200;
const IV_BYTES = 12;
const encoder = new TextEncoder();
const label = encoder.encode("context alert picture v1");
const NO_STORE = { "Cache-Control": "no-store" };
const missing = () => new Response(null, { status: 404, headers: NO_STORE });

async function sealKey(secret) {
  if (typeof secret !== "string" || secret.length < 16) return null;
  const hmac = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signed = await crypto.subtle.sign("HMAC", hmac, label);
  return crypto.subtle.importKey("raw", signed, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export async function alertPicture(env, { workspaceId, userId, card, image }, now = Date.now()) {
  try {
    const url = new URL(env.PUBLIC_ORIGIN);
    if (url.protocol !== "https:" || url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    const ref = imageRefFor(image);
    if (!ref || !Number.isFinite(now) || ![workspaceId, userId, card].every(value => typeof value === "string" && value !== "")) return null;
    const seal = await sealKey(env.GATEWAY_SECRET);
    if (!seal) return null;
    const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
    const plain = encoder.encode(JSON.stringify({ workspaceId, userId, card, image: ref.leaf, expires: now + KEY_MS }));
    const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: label }, seal, plain);
    const bytes = new Uint8Array(IV_BYTES + sealed.byteLength);
    bytes.set(iv);
    bytes.set(new Uint8Array(sealed), IV_BYTES);
    const key = toBase64Url(bytes);
    return key.length <= MAX_KEY ? { picture: url.origin + ALERT_PICTURE_PATH, key } : null;
  } catch {
    // A picture is optional. The original alert still goes out.
    return null;
  }
}

export async function openPictureKey(env, key, now = Date.now()) {
  if (typeof key !== "string" || key.length > MAX_KEY || key.length < 40) return null;
  try {
    const bytes = fromBase64Url(key);
    if (toBase64Url(bytes) !== key) return null;
    const seal = await sealKey(env.GATEWAY_SECRET);
    if (!seal) return null;
    const iv = bytes.subarray(0, IV_BYTES);
    const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: label }, seal, bytes.subarray(IV_BYTES));
    const { workspaceId, userId, card, image, expires } = JSON.parse(new TextDecoder().decode(plain));
    if (!Number.isFinite(expires) || !Number.isFinite(now) || now >= expires || now < expires - KEY_MS) return null;
    return { workspaceId, userId, card, image };
  } catch {
    return null;
  }
}

export async function handleAlertPicture(request, env) {
  if (request.method !== "GET") return new Response(null, { status: 405, headers: { ...NO_STORE, Allow: "GET" } });
  try {
    const bearer = /^Bearer +([A-Za-z0-9_-]+)$/i.exec(request.headers.get("authorization") ?? "");
    const held = await openPictureKey(env, bearer?.[1]);
    if (!held) return missing();
    const { workspaceId, userId, card, image } = held;
    const ref = imageRefFor(image);
    const client = workspaceClient(env, workspaceId);
    if (!ref || (await client?.alertPicture({ userId, card, image }))?.may !== true) return missing();

    const { opened } = await openedFromObject({ workspaceId, actorUserId: userId, scope: "team", grantedGroups: [] }, env);
    if (!opened) return missing();
    const store = storeForOpenedBinding(opened, workspaceId, env);
    const file = await getWithLegacyFallback(store, ref.key);
    if (!file || file.size > MAX_PICTURE_BYTES) return missing();
    const bytes = await file.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength > MAX_PICTURE_BYTES) return missing();
    return new Response(bytes, { headers: { ...NO_STORE, "Content-Type": ref.mimeType, "X-Content-Type-Options": "nosniff" } });
  } catch {
    return missing();
  }
}
