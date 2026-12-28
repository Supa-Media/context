/**
 * CONTEXT TYPES A SAVED LOGIN OR CARD INTO TEX'S BROWSER ITSELF.
 *
 * Tex drives its browser through the screenshot Worker (`infra/site-shots`,
 * the `SITE_SHOTS` binding). When it signs in or pays with something saved,
 * it hands Context only where its browser is: the page's origin, the box
 * numbers, which browser (`provider`, its tag or session) and its lease. Context
 * opens the entry (`vault/fill.js`) and sends the one `fill` step to the same
 * Worker from here, so the value never passes through Tex
 * (docs/decisions/texting-assistant/vault.md). The Worker checks the page's
 * origin and the kind of box again as it types; what comes back is whether it
 * worked, never the value.
 *
 * `browser` below is what the moved tools (`fillLogin.js`, `fillCard.js`,
 * `makeLogin.js`) read: `currentOrigin`, `passwordBox` and `fillSecret`.
 */

const PROVIDERS = new Set(["browserbase", "browser-use", "cloudflare"]);
/** A payment's id, as the screenshot Worker reads it (`infra/site-shots/src/payment.ts`). */
const PAYMENT = /^[A-Za-z0-9_-]{8,128}$/;
const MAX_ORIGIN = 2048;
const MAX_TAG = 256;

const isText = (value, max) => typeof value === "string" && value.length > 0 && value.length <= max;

const counted = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/** The browser handle Tex sent, checked: `{ handle }` or `{ error }`. Never trusts its origin for more than which entry may open. */
export function checkHandle(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: "browser handle missing" };
  const provider = PROVIDERS.has(raw.provider) ? raw.provider : "cloudflare";
  const origin = raw.origin === null || raw.origin === undefined ? null : raw.origin;
  if (origin !== null) {
    if (!isText(origin, MAX_ORIGIN)) return { error: "browser handle: bad origin" };
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return { error: "browser handle: bad origin" };
    }
    if (parsed.origin !== origin) return { error: "browser handle: bad origin" };
  }
  const passwordBox = Number.isInteger(raw.password_box) && raw.password_box > 0 ? raw.password_box : null;
  const owner = isText(raw.owner, MAX_TAG) ? raw.owner : null;
  const session = isText(raw.session, MAX_TAG) ? raw.session : null;
  const holder = isText(raw.holder, MAX_TAG) ? raw.holder : null;
  if (provider !== "cloudflare" && owner === null) return { error: "browser handle: no owner" };
  if (provider === "cloudflare" && session === null && origin !== null) return { error: "browser handle: no session" };
  // The payment this browser is on, by Tex's code: a page with a card typed on it, and the yes it used, are that payment's alone.
  const named = raw.payment !== undefined && raw.payment !== null;
  if (named && !(typeof raw.payment === "string" && PAYMENT.test(raw.payment))) return { error: "browser handle: bad payment" };
  const payment = named ? raw.payment : null;
  const caps = raw.caps && typeof raw.caps === "object" && !Array.isArray(raw.caps) ? raw.caps : null;
  // The browser's generation the question's sign-ins were read in, and the one its work began in, with when that was (`browserGeneration.js`).
  const generation = counted(raw.generation);
  const began = counted(raw.began_generation);
  const beganAt = Number.isFinite(raw.began_at) && raw.began_at > 0 ? raw.began_at : null;
  return { handle: { provider, origin, passwordBox, owner, session, holder, payment, caps, generation, began, beganAt } };
}

async function post(binding, body) {
  return await binding.fetch("https://site-shots/browse", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

/** The `/browse` body for one fill step, on the browser the handle names. */
function bodyFor(handle, step) {
  const steps = [step];
  const holder = handle.holder !== null ? { holder: handle.holder } : {};
  if (handle.provider === "browserbase") return { provider: "browserbase", owner: handle.owner, steps, ...holder };
  if (handle.provider === "browser-use") return { provider: "browser-use", owner: handle.owner, steps, ...(handle.caps ? { caps: handle.caps } : {}), ...(handle.generation ? { generation: handle.generation } : {}), ...holder, ...(handle.payment !== null ? { payment: handle.payment } : {}) };
  return { session: handle.session, steps };
}

/**
 * The browser the moved tools type into. `binding` is the screenshot
 * Worker's (`env.SITE_SHOTS`); null, or a handle with no page, refuses each fill.
 */
export function browserTyper(binding, handle) {
  return {
    currentOrigin: () => handle.origin,
    passwordBox: () => handle.passwordBox,
    async fillSecret({ ref, value, origin, field }) {
      if (typeof binding?.fetch !== "function") return { ok: false, reason: "no browser open" };
      if (handle.origin === null) return { ok: false, reason: "no browser open" };
      let response;
      try {
        response = await post(binding, bodyFor(handle, { do: "fill", ref, value, origin, field }));
      } catch {
        return { ok: false, reason: "browser unavailable" };
      }
      const body = await response.json().catch(() => null);
      // Busy: another question holds the browser, and nothing ran (`browserLease.js`).
      if (response.status === 409 && body?.busy === true) return { ok: false, reason: "browser busy" };
      if (response.status === 409 && body?.retired === true) return { ok: false, reason: "this browser was signed out; open the page again" };
      const step = Array.isArray(body?.ran) ? body.ran[0] : null;
      if (response.ok && step?.ok === true) return { ok: true };
      // Only the Worker's reason, which never carries the value (`infra/site-shots/src/browse.ts`).
      return { ok: false, reason: typeof step?.reason === "string" && step.reason.length <= 300 ? step.reason : "browser unavailable" };
    },
  };
}
