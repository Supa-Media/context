/**
 * A ticket the control plane signs for one workspace's objects, for the doors only the gateway's Worker can open
 * (`texStore/door.js`, `workspaceStore/door.js`, `searchStoreDoor.js`, `http/threadsBackfillDoor.js`).
 *
 * It is the doors' second proof, beside the gateway secret. The older ticket is a random word kept as a row: written
 * for every action that reaches an object, asked back for by the gateway, and swept. Those were 17% of the control
 * plane's calls (2027-01-01). A signed one is neither stored nor asked about: it names its workspace, its owners and
 * its last moment, and the signature says who wrote it.
 *
 * It is signed with the key the control plane signs its sessions with (`JWT_PRIVATE_KEY`), which no gateway holds, and
 * checked against the public half the control plane publishes. So what the gateway secret alone opens is unchanged:
 * nothing. The two kinds of token can never stand in for one another: a session is issued by the deployment's own
 * address for `convex`, and this by `ISSUER` for `AUDIENCE`, and each side checks both names.
 */

const ISSUER = "context-control-plane";
const AUDIENCE = "context-workspace-objects";
const KEYS_PATH = "/.well-known/jwks.json";
const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

/** The longest ticket a door reads, of either kind. */
export const TICKET_MAX_LENGTH = 2_048;
/** The longest a signed ticket may live, whatever it says: twice what the control plane gives one. */
const LONGEST_LIFE_S = 600;
/** How far ahead of the gateway's clock the control plane's may be. */
const CLOCK_SKEW_S = 60;
/**
 * How long the published keys are kept, in the data center and then in an isolate: a key withdrawn is refused within the
 * two together, ten minutes. A ticket the kept keys do not hold for has the control plane itself asked, past the data
 * center's copy, at most once a minute.
 */
const KEYS_KEPT_MS = 300_000;
const KEYS_AGAIN_MS = 60_000;
/** As long as any other question to the control plane may take (`controlPlane/client.js`). */
const KEYS_TIMEOUT_MS = 8_000;

const CHAT = /^chat:[A-Za-z0-9_-]{1,64}$/;
const WORKSPACE = /^[A-Za-z0-9_-]{1,64}$/;

/** Whether every owner is the workspace's own object or a group chat's: never another person's. */
const ownersHold = (workspaceId, owners) =>
  Array.isArray(owners) && owners.length > 0 && owners.every((owner) => owner === `person:${workspaceId}` || (typeof owner === "string" && CHAT.test(owner)));

const toBase64Url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const encode = (value) => toBase64Url(new TextEncoder().encode(JSON.stringify(value)));
const decode = (text) => JSON.parse(new TextDecoder().decode(fromBase64Url(text)));

/** Whether a ticket is a signed one. The older kind is one random word, with no dot in it. */
export const isSignedTicket = (ticket) => ticket.includes(".");

/**
 * The control plane's half. `privateKey` is a PKCS#8 PEM, its line breaks kept or turned into spaces.
 * @param {{privateKey: string, workspaceId: string, owners: string[], now: number, ttlMs: number}} ticket
 */
export async function signTicket({ privateKey, workspaceId, owners, now, ttlMs }) {
  if (!WORKSPACE.test(workspaceId) || !ownersHold(workspaceId, owners)) throw new Error("a ticket names only this workspace's own objects");
  const der = Uint8Array.from(atob(privateKey.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, RS256, false, ["sign"]);
  const iat = Math.floor(now / 1000);
  const said = `${encode({ alg: "RS256" })}.${encode({ iss: ISSUER, aud: AUDIENCE, workspaceId, owners, iat, exp: iat + Math.floor(ttlMs / 1000) })}`;
  const signature = await crypto.subtle.sign(RS256, key, new TextEncoder().encode(said));
  return `${said}.${toBase64Url(new Uint8Array(signature))}`;
}

/** Each control plane's published keys, by its address: `{keys, at, askedAt}`, `askedAt` when it was last asked itself. */
const held = new Map();

async function readKeys(base, { itself, fetchImpl }) {
  const response = await fetchImpl(`${base}${KEYS_PATH}`, {
    // Whoever answers here decides who is trusted: never an address this one sends on to.
    redirect: "manual",
    signal: AbortSignal.timeout(KEYS_TIMEOUT_MS),
    // Kept in the data center too, or every new isolate would ask the control plane. Only an answer is kept, never a failure.
    ...(itself ? {} : { cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": KEYS_KEPT_MS / 1000, "300-599": -1 } } }),
  });
  const body = response.ok ? await response.json() : null;
  const published = Array.isArray(body?.keys) ? body.keys.filter((jwk) => jwk?.kty === "RSA") : [];
  if (published.length === 0) throw new Error(`the control plane's keys could not be read (${response.status})`);
  return await Promise.all(published.map(({ n, e }) => crypto.subtle.importKey("jwk", { kty: "RSA", n, e, alg: "RS256", ext: true }, RS256, false, ["verify"])));
}

/**
 * The keys read now and kept. Each call makes its own read and only the keys are shared: a read belongs to the request
 * that began it, and one whose caller left never ends, so a call waiting on it would wait for good.
 */
async function keysFrom(base, { itself, now, fetchImpl }) {
  const askedBefore = held.get(base)?.askedAt;
  let keys;
  try {
    keys = await readKeys(base, { itself, fetchImpl });
  } catch (error) {
    console.warn(JSON.stringify({ event: "control_plane_failed", route: KEYS_PATH, reason: String(error?.name ?? "Error"), message: String(error?.message ?? "").slice(0, 120) }));
    throw error;
  }
  // The control plane's own answer, had by another call while this one read the data center's copy, is the newer one.
  const askedAt = held.get(base)?.askedAt;
  if (itself || askedAt === askedBefore) held.set(base, { keys, at: now, askedAt: itself ? now : askedAt ?? -Infinity });
  return keys;
}

/** For a test that changes the keys a control plane publishes. */
export const forgetPublishedKeys = () => held.clear();

/**
 * What a signed ticket opens, `{workspaceId, owners}`, or null when it is not one this control plane signed, is meant
 * for something else, or is over. Throws when the published keys cannot be read: nothing is known of the ticket then.
 * @param {string} ticket
 * @param {{base: string, now?: number, fetchImpl?: typeof fetch}} at `base` is the control plane's address
 */
export async function openSignedTicket(ticket, { base, now = Date.now(), fetchImpl = (...args) => globalThis.fetch(...args) }) {
  const parts = ticket.split(".");
  if (parts.length !== 3) return null;
  let header;
  let claims;
  let signature;
  try {
    header = decode(parts[0]);
    claims = decode(parts[1]);
    signature = fromBase64Url(parts[2]);
  } catch {
    return null;
  }
  const at = now / 1000;
  if (header?.alg !== "RS256" || claims?.iss !== ISSUER || claims.aud !== AUDIENCE) return null;
  if (!Number.isFinite(claims.iat) || !Number.isFinite(claims.exp) || claims.exp - claims.iat > LONGEST_LIFE_S) return null;
  if (claims.iat > at + CLOCK_SKEW_S || claims.exp <= at) return null;
  if (typeof claims.workspaceId !== "string" || !WORKSPACE.test(claims.workspaceId) || !ownersHold(claims.workspaceId, claims.owners)) return null;
  const said = new TextEncoder().encode(`${parts[0]}.${parts[1]}`);
  const holds = async (keys) => {
    for (const key of keys) if (await crypto.subtle.verify(RS256, key, signature, said)) return true;
    return false;
  };
  const kept = held.get(base);
  const keys = kept !== undefined && now - kept.at < KEYS_KEPT_MS ? kept.keys : await keysFrom(base, { itself: false, now, fetchImpl });
  const opened = { workspaceId: claims.workspaceId, owners: claims.owners };
  if (await holds(keys)) return opened;
  // The key may have changed since those were published. Another call may have found the new one while this one looked.
  const since = held.get(base);
  if (since !== undefined && since.keys !== keys && (await holds(since.keys))) return opened;
  if (now - (since?.askedAt ?? -Infinity) < KEYS_AGAIN_MS) return null;
  return (await holds(await keysFrom(base, { itself: true, now, fetchImpl }))) ? opened : null;
}
