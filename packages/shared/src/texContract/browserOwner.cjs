/**
 * TEX'S BROWSER TAGS: which Browserbase browser is whose.
 *
 * Tex finds a person's (or a group chat's) browser again by this tag, and
 * Context checks it before typing a saved login or card into that browser
 * (`apps/mcp/src/tools/vaultType.js`), so both sides make it the same way.
 * Made from the person's id and the deployment's `GATEWAY_SECRET`, never
 * from a request; never sent to a model.
 */

/** The person's browser tag, or null when this deployment cannot make one. */
async function browserOwner(env, userId) {
  const secret = typeof env?.GATEWAY_SECRET === "string" ? env.GATEWAY_SECRET : "";
  if (!secret || typeof userId !== "string" || !userId) return null;
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`tex-browser:${userId}`));
  return [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * A group chat's browser tag (the owner, 2026-10-24): one browser per chat and
 * set of people in it, so a sign-in code texted after Tex asks for it lands in
 * the same browser, and somebody added to the chat gets a new one. Its own
 * label, so it never equals any person's tag.
 */
async function groupBrowserOwner(env, group) {
  if (typeof group?.key !== "string" || !group.key || typeof group?.members !== "string" || !group.members) return null;
  return await browserOwner(env, `group:${group.key}:${group.members}`);
}

module.exports = { browserOwner, groupBrowserOwner };
