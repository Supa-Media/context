// Takes secrets out of what a helper wrote before any of it is kept. Runs in the box (`Dockerfile`).

/** How much of a helper's stderr is kept, after scrubbing: enough to read the last error, never a transcript. */
export const STDERR_TAIL = 500;

// The same shapes `packages/shared/src/botTranscript.cjs` scrubs; this file runs alone in the container.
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
const AUTH_HEADER = /\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]{12,}/gi;
const NAMED_SECRET =
  /(["']?\b[A-Za-z0-9_.-]*(?:secret|token|passw(?:or)?d|passphrase|api[_-]?key|apikey|access[_-]?key|private[_-]?key|client[_-]?secret|authorization|x-upload-ticket|credential|cookie|session[_-]?id)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(["']?)([^\s"',;}{)]{4,})\2/gi;
const LONG_OPAQUE = /\b(?=[A-Za-z0-9_+/=-]*[0-9])(?=[A-Za-z0-9_+/=-]*[A-Za-z])[A-Za-z0-9_+/=-]{40,}\b/g;

/** The last characters of a helper's stderr, secrets and control characters taken out, on one line. */
export function stderrTail(text, max = STDERR_TAIL) {
  // Scrub before cutting, so a token split by the cut can't survive as a fragment the patterns miss.
  let value = String(text ?? "");
  for (const pattern of SECRET_PATTERNS) value = value.replace(pattern, "[redacted]");
  value = value.replace(AUTH_HEADER, (_m, scheme) => scheme + " [redacted]");
  value = value.replace(NAMED_SECRET, (_m, name, quote) => name + quote + "[redacted]" + quote);
  value = value.replace(LONG_OPAQUE, "[redacted]");
  value = value.replace(/\+\d[\d\s().-]{7,}\d/g, "[phone]").replace(/(?<!\d)\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}(?!\d)/g, "[phone]").replace(/(?<![\d.])\d{10,15}(?![\d.])/g, "[phone]");
  // eslint-disable-next-line no-control-regex
  value = value.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x1f\x7f]+/g, " ").replace(/\s+/g, " ").trim();
  return value.length > max ? value.slice(value.length - max) : value;
}

/** Whether a value with a secret's name looks like one, and not like code (`token: string`, `apiKey = config.key`). */
const looksSecret = (value) => value.length >= 8 && /[0-9]/.test(value) && /[A-Za-z]/.test(value) && !/^(?:process|env|config)\b/.test(value);

/** Text with its secrets taken out and nothing else changed, for a conversation that is read again. */
export function withoutSecrets(text) {
  let value = text;
  for (const pattern of SECRET_PATTERNS) value = value.replace(pattern, "[redacted]");
  return value.replace(AUTH_HEADER, (_m, scheme) => scheme + " [redacted]")
    .replace(NAMED_SECRET, (all, name, quote, secret) => (looksSecret(secret) ? name + quote + "[redacted]" + quote : all));
}

/** A JSON field's value, taken out whole when its name says it is a secret and it looks like one. */
export const fieldWithoutSecret = (name, value) =>
  /secret|token|passw|passphrase|api[_-]?key|access[_-]?key|private[_-]?key|authorization|credential|cookie/i.test(name ?? "") && looksSecret(value) ? "[redacted]" : withoutSecrets(value);
