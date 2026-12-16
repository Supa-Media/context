#!/usr/bin/env node
/**
 * Upload one picture file to Context from a sandbox, as raw bytes.
 *
 * Why this exists: some sandboxed agents' shells mangle binary request bodies
 * (bytes outside UTF-8 come out as U+FFFD), so the one-time `curl` command that
 * write action "upload" answers with sends text, not the PNG, and the upload
 * answers 415. Node reads the file into a Buffer and sends that Buffer, so the
 * bytes never pass through a string or a shell (2026-11-29, a stopgap until
 * write takes the picture itself).
 *
 * Usage:
 *   node scripts/context-image-upload.mjs meta <file> [--name <name>]
 *     prints {"name","sha256","bytes"} to pass in write { action: "upload", args: { files: [...] } }
 *   CONTEXT_IMAGE_UPLOAD_TOKEN=<token> node scripts/context-image-upload.mjs put <file> <url> [--sha256 <hex>] [--bytes <n>]
 *     PUTs the file's raw bytes to the URL from the upload answer, with the
 *     ticket from that answer in X-Upload-Ticket (a bot box's egress replaces
 *     Authorization on the gateway's host); prints the HTTP status and one line.
 *   node scripts/context-image-upload.mjs --self-test
 *
 * The token comes from CONTEXT_IMAGE_UPLOAD_TOKEN (preferred: it stays out of
 * the process list) or --token. It is never printed, logged or written.
 * Node built-ins only.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { fileURLToPath } from "node:url";

export const TOKEN_ENV = "CONTEXT_IMAGE_UPLOAD_TOKEN";

/** The picture types the upload takes, from the file's first bytes. */
export function sniffContentType(buf) {
  const starts = (bytes, at = 0) => bytes.every((b, i) => buf[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38])) return "image/gif";
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  if (starts([0x66, 0x74, 0x79, 0x70], 4)) {
    const brand = buf.subarray(8, 12).toString("latin1");
    if (["heic", "heix", "hevc", "hevx", "mif1", "msf1"].includes(brand)) return "image/heic";
  }
  return null;
}

/** { name, sha256, bytes } for a Buffer. */
export function describe(buf, name) {
  return { name, sha256: createHash("sha256").update(buf).digest("hex"), bytes: buf.length };
}

/** Checks the Buffer against what the caller hashed; returns a problem or null. */
export function mismatch(buf, { sha256, bytes } = {}) {
  const meta = describe(buf, "");
  if (bytes !== undefined && Number(bytes) !== meta.bytes) return `the file is ${meta.bytes} bytes, not ${bytes}`;
  if (sha256 !== undefined && String(sha256).toLowerCase() !== meta.sha256) return `the file's sha256 is ${meta.sha256}, not ${sha256}`;
  return null;
}

/** Only https, or http to this machine for a local gateway. */
export function checkUrl(raw) {
  let url;
  try {
    url = new URL(raw);
  } catch {
    return "the upload URL is not a URL";
  }
  if (url.protocol === "https:") return null;
  if (url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)) return null;
  return "the upload URL must be https";
}

/** PUTs the Buffer itself. Returns { status, ok, body } and never echoes the token. */
export async function putBytes(buf, url, token, fetchImpl = fetch) {
  const contentType = sniffContentType(buf) ?? "application/octet-stream";
  const response = await fetchImpl(url, {
    method: "PUT",
    headers: { "X-Upload-Ticket": token, "Content-Type": contentType, "Content-Length": String(buf.length) },
    body: buf,
    // A redirect would carry the ticket header somewhere else; refuse it.
    redirect: "error",
  });
  const text = await response.text().catch(() => "");
  return { status: response.status, ok: response.ok, body: redact(text, token).slice(0, 300) };
}

function redact(text, token) {
  return token ? String(text).split(token).join("[token]") : String(text);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith("--")) {
      const key = arg.slice(2);
      if (key === "self-test") flags[key] = true;
      else flags[key] = argv[++i];
    } else positional.push(arg);
  }
  return { positional, flags };
}

const USAGE =
  "usage: node scripts/context-image-upload.mjs meta <file> [--name <name>]\n" +
  `       ${TOKEN_ENV}=<token> node scripts/context-image-upload.mjs put <file> <url> [--sha256 <hex>] [--bytes <n>]\n` +
  "       node scripts/context-image-upload.mjs --self-test";

export async function main(argv, { env = process.env, out = console.log, err = console.error, fetchImpl = fetch } = {}) {
  const { positional, flags } = parseArgs(argv);
  if (flags["self-test"]) return selfTest(out, err);
  const [mode, file, url] = positional;
  if (mode === "meta" && file) {
    const buf = readFileSync(file);
    out(JSON.stringify(describe(buf, flags.name ?? basename(file))));
    return 0;
  }
  if (mode === "put" && file && url) {
    const token = env[TOKEN_ENV] || flags.token;
    if (!token) {
      err(`failed: no token; set ${TOKEN_ENV} to the ticket from the upload answer`);
      return 2;
    }
    const urlProblem = checkUrl(url);
    if (urlProblem) {
      err(`failed: ${urlProblem}`);
      return 2;
    }
    const buf = readFileSync(file);
    const problem = mismatch(buf, { sha256: flags.sha256, bytes: flags.bytes });
    if (problem) {
      err(`failed: ${problem}; nothing sent`);
      return 1;
    }
    if (!sniffContentType(buf)) err("warning: not a PNG, JPEG, GIF, WebP or HEIC file; the upload will likely refuse it");
    const meta = describe(buf, basename(file));
    let result;
    try {
      result = await putBytes(buf, url, token, fetchImpl);
    } catch (error) {
      err(`failed: the PUT did not complete: ${redact(error?.cause?.code ?? error?.message ?? "error", token)}`);
      return 1;
    }
    out(`HTTP ${result.status}`);
    if (result.ok) {
      out(`uploaded ${meta.name} (${meta.bytes} bytes, sha256 ${meta.sha256}); now write the note with images: [{ name, sha256 }]`);
      return 0;
    }
    err(`failed: the upload answered ${result.status}${result.body ? `: ${result.body}` : ""}`);
    return 1;
  }
  err(USAGE);
  return 2;
}

/** No network: a real PNG hashes right, a U+FFFD-mangled body fails the check, a mocked PUT gets the Buffer. */
export async function selfTest(out = console.log, err = console.error) {
  const failures = [];
  const check = (label, ok) => (ok ? null : failures.push(label));
  // A whole 1x1 PNG: every byte past the signature's 0x89 is outside ASCII somewhere.
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  const meta = describe(png, "dot.png");
  check("bytes counted", meta.bytes === png.length && meta.bytes === 70);
  check("sha256 matches node:crypto", meta.sha256 === createHash("sha256").update(png).digest("hex"));
  check("PNG sniffed", sniffContentType(png) === "image/png");
  check("matching file passes", mismatch(png, { sha256: meta.sha256, bytes: meta.bytes }) === null);
  // What a mangling shell sends: the bytes read as UTF-8 text and re-encoded.
  const mangled = Buffer.from(png.toString("utf8"), "utf8");
  check("mangled body has U+FFFD", mangled.includes(Buffer.from("�", "utf8")));
  check("mangled body fails the hash check", mismatch(mangled, { sha256: meta.sha256 }) !== null);
  check("mangled body is not sniffed as PNG", sniffContentType(mangled) === null);
  check("http to elsewhere refused", checkUrl("http://mcp.example/api/image-upload") !== null);
  check("https accepted", checkUrl("https://mcp.example/api/image-upload") === null);

  const token = "fake-ticket-for-self-test";
  let sent;
  const mockFetch = async (url, init) => {
    sent = { url, init };
    return new Response(`{"ok":true,"echo":"${token}"}`, { status: 201 });
  };
  const result = await putBytes(png, "https://mcp.example/api/image-upload", token, mockFetch);
  check("PUT method", sent.init.method === "PUT");
  check("body is the Buffer, not a string", Buffer.isBuffer(sent.init.body) && typeof sent.init.body !== "string");
  check("body is the exact bytes", Buffer.compare(sent.init.body, png) === 0);
  check("Content-Type sniffed", sent.init.headers["Content-Type"] === "image/png");
  check("ticket in X-Upload-Ticket", sent.init.headers["X-Upload-Ticket"] === token);
  check("no Authorization header for an egress proxy to swap", sent.init.headers.Authorization === undefined);
  check("redirects refused", sent.init.redirect === "error");
  check("status returned", result.status === 201 && result.ok);
  check("token redacted from the answer", !result.body.includes(token));

  if (failures.length) {
    err(`context-image-upload self-test failed: ${failures.join("; ")}`);
    return 1;
  }
  out("context-image-upload self-test passed");
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
