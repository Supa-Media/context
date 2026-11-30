"use strict";
/**
 * The keys and etags a store adapter accepts, and its root prefix: the checks every adapter runs at its boundary, so
 * `S3Store`, `R2Store` and Tex's store over its object accept and reject exactly the same keys. Moved from
 * `apps/mcp/src/store/index.js`, which re-exports them, into the shared code Tex's tree takes with it.
 */

// The decoding lives with `normalizePath` in a pure contract Tex reads too (`../texContract/notePath.cjs`).
const { decodeSegment } = require("../texContract/notePath.cjs");

const MAX_ETAG_LENGTH = 256;
/** Normalize an etag so S3's quoted form compares equal to R2's bare form. */
function normalizeEtag(value) {
  if (typeof value !== "string") return value;
  return value
    .trim()
    .replace(/^W\//i, "")
    .replace(/^"(.*)"$/, "$1");
}

/**
 * An etag is about to be interpolated into an `If-Match` header. RFC 7232
 * allows `%x21 / %x23-7E` inside an entity-tag, which excludes the quote we add
 * ourselves and every control character — so a CR/LF can never split the header
 * and a quote can never terminate it early.
 */
function assertSafeEtag(value) {
  if (typeof value !== "string" || !value || value.length > MAX_ETAG_LENGTH) {
    throw new Error("unsafe etag: an etag must be a non-empty string of at most 256 characters");
  }
  if (!/^[\x21\x23-\x7e]+$/.test(value)) {
    throw new Error("unsafe etag: an etag must not contain quotes, control characters, or non-ASCII");
  }
  return value;
}

/** S3 caps object keys at 1024 characters; anything longer is a bug or an attack. */
const MAX_KEY_LENGTH = 1024;
/** NUL and other control characters, plus the backslash some backends fold to "/". */
const FORBIDDEN_KEY_CHARS = /[\u0000-\u001f\u007f\\]/;



/**
 * Why the adapter validates at all: `encodeRfc3986` does not encode "." (it is
 * RFC 3986 unreserved), so a literal ".." survives encoding and the WHATWG URL
 * parser removes dot segments when `url.pathname` is assigned — silently
 * rewriting the key, escaping the rootPrefix, and even dropping the bucket
 * segment. The signature is computed after that rewrite, so the request is
 * valid, correctly signed, and pointed somewhere the caller never asked for.
 * Reject instead of normalizing: a caller that meant "a/../b.md" has a bug.
 */
function describeKeyProblem(key, { allowTrailingSlash }) {
  if (typeof key !== "string") return "must be a string";
  if (!key) return "must not be empty";
  if (key.length > MAX_KEY_LENGTH) return `must be at most ${MAX_KEY_LENGTH} characters`;
  if (FORBIDDEN_KEY_CHARS.test(key)) return "must not contain control characters or backslashes";
  const segments = key.split("/");
  for (let index = 0; index < segments.length; index += 1) {
    const segment = segments[index];
    const isLast = index === segments.length - 1;
    if (segment === "") {
      if (isLast && allowTrailingSlash && segments.length > 1) continue;
      return "must not contain an empty path segment";
    }
    const decoded = decodeSegment(segment);
    if (segment === "." || decoded === ".") return 'must not contain a "." path segment';
    if (segment === ".." || decoded === "..") return 'must not contain a ".." path segment';
  }
  return null;
}

/**
 * Guard an object key at the adapter boundary, so `S3Store` and `R2Store` agree
 * on exactly which keys are addressable. The message never echoes the key:
 * keys are the customer's own note paths and gateway logs do not carry them.
 */
function assertSafeKey(key) {
  const problem = describeKeyProblem(key, { allowTrailingSlash: false });
  if (problem) throw new Error(`unsafe storage key: a key ${problem}`);
  return key;
}

/** Same rules as a key, but "" means the whole bucket and a trailing "/" is normal. */
function assertSafePrefix(prefix) {
  if (prefix === undefined || prefix === null || prefix === "") return "";
  const problem = describeKeyProblem(prefix, { allowTrailingSlash: true });
  if (problem) throw new Error(`unsafe storage prefix: a prefix ${problem}`);
  return prefix;
}

/**
 * "" or a prefix guaranteed to end in exactly one "/".
 *
 * Validated like any other prefix: a rootPrefix is configuration, but it is
 * still a path, and `".."` in it would escape the bucket on every request.
 */
function normalizeRootPrefix(value) {
  if (!value) return "";
  const trimmed = String(value).replace(/^\/+/, "").replace(/\/+$/, "");
  if (!trimmed) return "";
  assertSafePrefix(trimmed);
  return `${trimmed}/`;
}

/** Caller key → backend key. */
function applyRootPrefix(rootPrefix, key) {
  return rootPrefix ? `${rootPrefix}${key}` : key;
}

/** Backend key → caller key. Returns null for anything outside the prefix. */
function stripRootPrefix(rootPrefix, key) {
  if (!rootPrefix) return key;
  return key.startsWith(rootPrefix) ? key.slice(rootPrefix.length) : null;
}

/**
 * Re-key a backend list page into caller-visible keys.
 *
 * One honest exception to "nothing above the adapter sees the rootPrefix":
 * `page.cursor` is passed through verbatim, and an S3 continuation token is
 * base64 of the last backend key — prefix included. It is not rewritten
 * because it is an opaque token the same adapter must hand back to the same
 * backend unchanged; re-encoding it would only obfuscate. It is safe because
 * the cursor never escapes the pagination loops in `src/index.js`: it is never
 * returned by a tool, never logged, and never stored. If a cursor ever becomes
 * caller-visible, that claim has to be re-examined.
 */
function stripListResult(rootPrefix, page) {
  if (!rootPrefix) return page;
  const objects = [];
  for (const object of page.objects || []) {
    const key = stripRootPrefix(rootPrefix, object.key);
    if (key !== null) objects.push({ ...object, key });
  }
  const delimitedPrefixes = [];
  for (const prefix of page.delimitedPrefixes || []) {
    const stripped = stripRootPrefix(rootPrefix, prefix);
    if (stripped !== null) delimitedPrefixes.push(stripped);
  }
  return { ...page, objects, delimitedPrefixes };
}

module.exports = { MAX_ETAG_LENGTH, MAX_KEY_LENGTH, normalizeEtag, assertSafeEtag, assertSafeKey, assertSafePrefix, normalizeRootPrefix, applyRootPrefix, stripRootPrefix, stripListResult };
