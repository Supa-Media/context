/**
 * A person's own Tex hub address (`hubLinks.js`) and the handle it is built from (`ownHandle`, `http/texComputer.js`):
 * the handle is read off the grant, never off the request.
 */

const { appOriginOf } = require("../texShared/noteAppLink.cjs");

/**
 * The handle a person's own page lives at: the slug of the personal workspace
 * they own, or null. Never somebody else's personal workspace they are a
 * member of, which also has kind "personal".
 */
function ownHandle(session) {
  const own = (session?.workspaces || []).find((w) => w?.kind === "personal" && w?.role === "owner");
  return typeof own?.slug === "string" && own.slug ? own.slug : null;
}

const HANDLE = /^[a-z0-9-]{2,32}$/;

/** `<origin>/tex/@<handle>`, or null without an https origin or a handle. */
function personHubUrl(env, session) {
  const origin = appOriginOf(env);
  const handle = String(ownHandle(session) ?? "").toLowerCase();
  return origin !== null && HANDLE.test(handle) ? `${origin}/tex/@${handle}` : null;
}

/**
 * The person's own browser view, full screen, where they take a handoff over (`http/texComputer.js`, `agent/turnWeb.js`):
 * `<origin>/tex/@<handle>?view=computer&full=1`, or null without an https origin or a handle.
 */
function texViewerUrl(env, session) {
  const handle = ownHandle(session);
  const origin = typeof env?.APP_ORIGIN === "string" ? env.APP_ORIGIN : "";
  if (handle === null || !/^https:\/\/[^/]+$/.test(origin.replace(/\/$/, ""))) return null;
  return `${origin.replace(/\/$/, "")}/tex/@${handle}?view=computer&full=1`;
}

module.exports = { ownHandle, personHubUrl, texViewerUrl };
