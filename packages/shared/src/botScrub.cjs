"use strict";

function scrubSecrets(value) {
const REDACTED = "[redacted]";
const PHONE_REDACTED = "[phone]";

/**
 * Each pattern is something that must not reach a note: keys and tokens by their known shapes, a `name: value` whose
 * name says it is secret, a bearer header, a JSON web token, a private key block, and long unbroken runs of key-like
 * characters. Over-matching costs a word in a transcript; under-matching leaks a credential into a note.
 */
const SECRET_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g,
  /\bsk-ant-[A-Za-z0-9_-]{8,}/g,
  /\bsk-(?:proj-|live_|test_)?[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g,
  /\bxox[abposr]-[A-Za-z0-9-]{10,}/g,
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bAIza[A-Za-z0-9_-]{30,}/g,
  /\b(?:cat|cgt|crt|ctx)_[A-Za-z0-9_-]{24,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  /\b(?:whsec|rk_live|rk_test|pk_live|sk_live|sk_test)_[A-Za-z0-9]{10,}/g,
];
/** `Bearer <token>` and `Basic <token>`: the scheme stays, the token goes. */
const AUTH_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
/** `api_key: x`, `"password": "x"`, `TOKEN=x`: the name stays, the value goes. */
const NAMED_SECRET =
  /(["']?\b[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|passphrase|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|authorization|x-upload-ticket|credential|cookie|session[_-]?id)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)([^\s"',;}{)]{4,})\2/gi;
/** A long run of key-like characters with both letters and digits; ids people read are shorter or plain words. */
const LONG_OPAQUE = /\b(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{40,}\b/g;
/**
 * Phone numbers: international (`+44 20 7946 0958`), North American (`(212) 555-0142`, `212-555-0142`,
 * `212.555.0142`), or a bare run of 10 to 15 digits. A date or a time never has that many digits together.
 */
const PHONES = [
  /\+\d[\d\s().-]{7,}\d/g,
  /(?<!\d)\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g,
  /(?<![\d.])\d{10,15}(?![\d.])/g,
];

/** The text with every secret-shaped run and every phone number replaced. */

  let text = String(value ?? "");
  for (const pattern of SECRET_PATTERNS) text = text.replace(pattern, REDACTED);
  text = text.replace(AUTH_HEADER, (_match, scheme) => `${scheme} ${REDACTED}`);
  text = text.replace(NAMED_SECRET, (_match, name, quote) => `${name}${quote}${REDACTED}${quote}`);
  text = text.replace(LONG_OPAQUE, REDACTED);
  for (const pattern of PHONES) text = text.replace(pattern, PHONE_REDACTED);
  return text;
}

module.exports = { scrubSecrets };
