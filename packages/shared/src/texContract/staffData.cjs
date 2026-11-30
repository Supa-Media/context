/**
 * TEX'S STAFF FIGURES AND THE FEEDBACK SWITCH, ASKED OF TEX'S OWN WORKER (the Tex/Context split, 2026-11-30).
 *
 * Tex's figures (texts in and out, people and chats, notes made, spend, conversation scores) and each person's yes to
 * sharing their finished conversations with the team used to be answered by Context's control plane. They are Tex's
 * data, so Tex's Worker answers them, and Context's staff console and Settings → Feedback ask it through the gateway,
 * which hands each call to Tex over its `TEXTING` binding:
 *
 *   - `POST STAFF_DATA_PATH` `{ op, ...args }`, the bearer the person's own control-plane sign-in token (the console's
 *     session token). The gateway passes the token on untouched and decides nothing; Tex's Worker asks the control
 *     plane whether that sign-in is staff (`functions/admin:amIAdmin`, a public query, answered for its caller alone)
 *     and answers only when it is. Ops: `stats` `{ from?, to? }`, `spend` `{ days? }`, `review_scores` `{ days? }`.
 *   - `POST FEEDBACK_SHARING_PATH` `{ share? }` on the console's own grant (`context_console`, a personal workspace's
 *     owner). The gateway hands Tex the grant's person and nothing from the body but `share`; absent only asks.
 *
 * Answers are `{ status: "ok", data }`, `{ status: "refused" }` (not staff, or not the console's own grant) or
 * `{ status: "unavailable" }` (Tex's Worker unreachable). Facts and numbers only, never a person, a chat or a word.
 */

const STAFF_DATA_PATH = "/tex/staff-data";
const FEEDBACK_SHARING_PATH = "/tex/feedback-sharing";
const STAFF_DATA_OPS = Object.freeze(["stats", "spend", "review_scores"]);
/** The longest bearer passed on; a control-plane sign-in token is far shorter. */
const MAX_TOKEN_CHARS = 4096;

const finiteOrUndefined = (value) => (typeof value === "number" && Number.isFinite(value) ? value : undefined);

/** A staff call read strictly: `{ op, from?, to?, days? }` with only the fields its op takes, or null. */
function staffDataRequest(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const op = body.op;
  if (!STAFF_DATA_OPS.includes(op)) return null;
  if (op === "stats") {
    const from = finiteOrUndefined(body.from);
    const to = finiteOrUndefined(body.to);
    return { op, ...(from === undefined ? {} : { from }), ...(to === undefined ? {} : { to }) };
  }
  const days = finiteOrUndefined(body.days);
  return { op, ...(days === undefined ? {} : { days }) };
}

/** The Feedback switch's call: `{ share? }`, or null for anything else. */
function sharingRequest(body) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  if (body.share === undefined) return {};
  return typeof body.share === "boolean" ? { share: body.share } : null;
}

/** The bearer of an `Authorization` header, when it is one plausible token; otherwise null. */
function bearerOf(header) {
  if (typeof header !== "string") return null;
  const match = /^Bearer ([A-Za-z0-9._~+/=-]+)$/.exec(header.trim());
  return match !== null && match[1].length <= MAX_TOKEN_CHARS ? match[1] : null;
}

module.exports = { STAFF_DATA_PATH, FEEDBACK_SHARING_PATH, STAFF_DATA_OPS, MAX_TOKEN_CHARS, staffDataRequest, sharingRequest, bearerOf };
