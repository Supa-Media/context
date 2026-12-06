/**
 * VALUES THAT MUST NEVER BE PUBLIC, AS ONE SCANNER (docs/tex-departure.md).
 *
 * Shared by the dry run of the fresh public tree (`scripts/public-tree-dry-run.mjs`) and the ratchet that keeps the
 * counts from rising (`scripts/check-public-values.mjs`). Each rule is a category, a name and what it finds in one
 * line: private keys and provider-shaped tokens, internal hostnames, account ids next to the word account, and
 * fixture emails and phone numbers that look real. check-public-values.mjs prints a finding's rule and place and
 * nothing of its value; `masked` is for the local dry-run report (public-tree-dry-run.mjs) only.
 */

// The widest cut. Tex's Workers have already left (2026-11-29).
export const LEAVES = ["packages/tex", "packages/lab"];

export const BINARY = /\.(png|jpe?g|gif|webp|ico|icns|pdf|zip|gz|woff2?|ttf|otf|mp3|m4a|wav|mp4|mov|wasm|db|sqlite|node|lockb)$/i;
export const MAX_BYTES = 4 << 20;

// A reserved domain, or a host label that names itself a placeholder (`push-sa@example-project.iam.gserviceaccount.com`).
const RESERVED_EMAIL = /@(?:(?:[a-z0-9-]+\.)*(?:example\.(?:com|org|net)|example|test|invalid|localhost)|(?:[a-z0-9-]+\.)*example-[a-z0-9-]*\.(?:[a-z0-9-]+\.)+[a-z]{2,})$/i;
// Role addresses that are public by design: support lines, and the reviewer logins handed to app-store and directory
// reviewers (`<who>-review@`), whose passwords live in secrets and never here.
const SAFE_EMAIL = /^(?:noreply|no-reply|security|support|hello|dev-null|[a-z]+-review)@/i;
// Addresses a provider documents for everyone: GitHub's noreply, Google's Gmail push sender.
const PUBLIC_SENDER = /@(?:users\.noreply\.github\.com|anthropic\.com)$|^gmail-api-push@system\.gserviceaccount\.com$/i;
// A 32-hex value nobody could hold: the hex digits in order, or one digit repeated.
const PLACEHOLDER_HEX = /^(?:(?:0123456789abcdef){2}|(?:fedcba9876543210){2}|([0-9a-f])\1{31})$/;
const SAFE_HOST_PART = /^(?:example|fake|fixture|other|your-|<|\$\{|my-|preview|staging|context-[a-z-]*pr\d+)/i;
// A North American number written with separators or parentheses, in any of the usual punctuated forms (an area code
// in parentheses or followed by a dot, dash or space, then the exchange and line). The lookbehind and lookahead keep
// it out of longer digit runs, versions, dates, IP addresses and hex ids. It needs a separator, so a bare ten-digit
// run is not a phone number here.
const NANP_SEPARATED = /(?<![\w.+-])(?:\+?1[ .-]?)?(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]\d{4}(?!\d|[.-]\d)/g;
// Ten digits whose area code or exchange is 555: the fake numbers the docs and fixtures use (`555-01xx` included).
const is555 = (ten) => ten.slice(0, 3) === "555" || ten.slice(3, 6) === "555";

/** Each rule: a category, a name, and what it finds in one line (an array of matched values). */
export const RULES = [
  ["secret", "private key", (line) => line.match(/-----BEGIN (?:RSA |EC |DSA |OPENSSH |ENCRYPTED )?PRIVATE KEY-----/g)],
  ["secret", "Anthropic-shaped key", (line) => line.match(/\bsk-ant-[A-Za-z0-9_-]{20,}/g)],
  ["secret", "OpenAI-shaped key", (line) => line.match(/\bsk-(?:proj-)?[A-Za-z0-9]{32,}\b/g)],
  ["secret", "GitHub token", (line) => line.match(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b|\bgithub_pat_[A-Za-z0-9_]{40,}\b/g)],
  ["secret", "Slack token", (line) => line.match(/\bxox[abposr]-[A-Za-z0-9-]{20,}/g)],
  ["secret", "AWS access key", (line) => (line.match(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g) ?? []).filter((key) => !key.includes("EXAMPLE"))],
  ["secret", "Google API key", (line) => line.match(/\bAIza[0-9A-Za-z_-]{35}\b/g)],
  ["secret", "Stripe key", (line) => line.match(/\b(?:sk|rk)_live_[A-Za-z0-9]{20,}\b/g)],
  ["secret", "Resend key", (line) => line.match(/\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}\b/g)],
  ["secret", "webhook signing secret", (line) => line.match(/\bwhsec_[A-Za-z0-9+/]{24,}/g)],
  ["secret", "JWT", (line) => line.match(/\beyJ[A-Za-z0-9_-]{15,}\.eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{20,}/g)],
  [
    "secret",
    "long value assigned to a secret-sounding name",
    (line) => {
      const found = [];
      for (const match of line.matchAll(/\b[A-Za-z_]*(?:SECRET|TOKEN|API_?KEY|PASSWORD|PRIVATE_KEY)[A-Za-z_]*\s*[:=]\s*["'`]([A-Za-z0-9+/_=-]{32,})["'`]/gi)) {
        if (entropy(match[1]) >= 4.0 && !/(?:not-?a-?real|not-a-secret|fake|fixture|example|dummy|placeholder|test|local-|bench-|preview-)/i.test(match[1]) && /[A-Z]/.test(match[1]) && /[a-z]/.test(match[1]) && /\d/.test(match[1])) found.push(match[1]);
      }
      return found.length > 0 ? found : null;
    },
  ],
  [
    "hostname",
    "Workers subdomain",
    (line) => (line.match(/\b[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev\b/gi) ?? []).filter((host) => !SAFE_HOST_PART.test(host.split(".")[1] ?? "")),
  ],
  ["hostname", "Convex deployment", (line) => (line.match(/\b[a-z]+-[a-z]+-\d{2,4}\.convex\.(?:cloud|site)\b/g) ?? []).filter((host) => !SAFE_HOST_PART.test(host))],
  ["hostname", "R2 endpoint", (line) => line.match(/\b[0-9a-f]{32}\.r2\.cloudflarestorage\.com\b/g)],
  ["hostname", "pages.dev or r2.dev host", (line) => (line.match(/\b[a-z0-9-]+\.(?:pages|r2)\.dev\b/gi) ?? []).filter((host) => !SAFE_HOST_PART.test(host))],
  ["account id", "32-hex id next to the word account", (line) => (/account/i.test(line) ? (line.match(/\b[0-9a-f]{32}\b/g) ?? []).filter((id) => !PLACEHOLDER_HEX.test(id)) : null)],
  // A provider's receipt number (`#NNNN-NNNN-NNNN`): it identifies the account that paid and can be quoted at that
  // provider's support, so it is an account id, not an invoice detail. An all-one-digit receipt is the fake to use.
  [
    "account id",
    "payment receipt number",
    (line) => (line.match(/(?<![\w-])#\d{4}-\d{4}-\d{4}(?![\d-])/g) ?? []).filter((id) => !/^#(\d)\1{3}-\1{4}-\1{4}$/.test(id)),
  ],
  [
    "fixture",
    "email outside the reserved domains",
    (line) => (line.match(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g) ?? []).filter((email) => !RESERVED_EMAIL.test(email) && !SAFE_EMAIL.test(email) && !PUBLIC_SENDER.test(email)),
  ],
  [
    "fixture",
    "phone number outside the 555 exchange",
    (line) => [
      ...(line.match(/\+1[2-9]\d{9}\b/g) ?? []).filter((phone) => !is555(phone.slice(2))),
      ...(line.match(NANP_SEPARATED) ?? []).filter((phone) => {
        const digits = phone.replace(/\D/g, "");
        return !is555(digits.length === 11 ? digits.slice(1) : digits);
      }),
    ],
  ],
];

/** Shannon entropy in bits per character. */
function entropy(text) {
  const counts = new Map();
  for (const character of text) counts.set(character, (counts.get(character) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / text.length;
    bits -= p * Math.log2(p);
  }
  return bits;
}

/** A value shown without giving it away: its first characters and its length. */
export const masked = (value) => `${value.slice(0, Math.min(6, Math.floor(value.length / 4)))}… (${value.length} chars)`;

/** Every finding in `text`: `{ category, name, rule, line, value }`, one per matched value. */
export function scanText(text) {
  const findings = [];
  text.split("\n").forEach((line, index) => {
    for (const [category, name, find] of RULES) {
      const found = find(line);
      if (found && found.length > 0) for (const value of found) findings.push({ category, name, rule: `${category}: ${name}`, line: index + 1, value });
    }
  });
  return findings;
}

/**
 * Every finding in several named texts (a pull request's title and body, each commit's message, a brief), each
 * with `where` ("body line 3", "commit 1a2b3c4 line 1"): the same rules as the files, no second set.
 */
export function scanParts(parts) {
  return parts.flatMap(({ where, text }) => scanText(String(text ?? "")).map((finding) => ({ ...finding, where: `${where} line ${finding.line}` })));
}

/**
 * A pull request's own words as `scanParts` reads them: its title, its body, and every commit message in it, as
 * check-public-values.mjs reads them from GitHub's GraphQL API, every page (`oid`, `messageHeadline`, `messageBody`).
 */
export function pullRequestParts({ title, body, commits } = {}) {
  return [
    { where: "title", text: title ?? "" },
    { where: "body", text: body ?? "" },
    ...(Array.isArray(commits) ? commits : []).map((c) => ({ where: `commit ${String(c?.oid ?? "").slice(0, 7) || "?"}`, text: [c?.messageHeadline, c?.messageBody].filter(Boolean).join("\n\n") })),
  ];
}

/** Whether a path is one that leaves the public repository with Tex. */
export function leaves(path) {
  return LEAVES.some((root) => path === root || path.startsWith(`${root}/`));
}
