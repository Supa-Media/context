/**
 * What a share link opens and how it looks where it is pasted, answered from the workspace object that holds it
 * (`workspaceStore/shareLinkOpens.js`; `docs/decisions/privacy-and-sharing/share-links-in-objects.md`):
 *
 * - `/share/open` `{token | handle+slug, path?}` → `{view}`, and `/share/picture` `{…, leaf}` → the picture: the app's
 *   own page, with the reader's sign-in where they have one.
 * - `/share/preview`, `/share/note`, `/share/short` and their cards: the edge, for whatever reads the link's tags.
 *
 * Nobody need be signed in, so the link is the whole authority and the object judges it on every ask. Everything it
 * refuses is one answer (`{view: null}`, no title, a 404), and a caller never learns which. A 503 is not an answer:
 * nothing could say. A card asked for by an address anybody could guess (`GUESSED`) gets no 503 once its workspace was
 * found, which would say the handle is somebody's. An open does, by a short name too: its reader is told to try again.
 * Nothing here names a workspace from what a caller sent but the one a token carries, and that one
 * answers only for a hash it holds (`shareTokens.js`).
 */

import { createControlPlane } from "../controlPlane.js";
import { SessionRefusal } from "../session.js";
import { openedForPublishedPicture } from "../store/objectBinding.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { shareIndexClient } from "../workspaceStore/shareIndex.js";
import { parseShareToken, shareTokenHash, shareTokenHome } from "../workspaceStore/shareTokens.js";
import published from "../../../../packages/shared/src/publishedImages.cjs";
import { coverVersion, shareCardNameOf } from "../../../../packages/shared/src/shareCard.cjs";
import { resolvePresentedSession } from "./presentedToken.js";
import { corsResponse, json } from "./responses.js";
import { imageRefFor } from "../tools/readImage.js";
import { readStored, reading } from "./sitePicture.js";

const MAX_BODY = 8_192;
const HANDLE = /^@?[a-z0-9][a-z0-9-]{0,62}$/i;
/** The app's own client (`CONSOLE_CLIENT_ID` in `apps/convex/functions/agentGrant.ts`): no other's sign-in opens a link. */
const CONSOLE_CLIENT_ID = "context_console";
const PRIVATE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

/** Nothing could say: the object, its links or the control plane were not there to ask. */
class CannotSay extends Error {}
/** The same, before anybody's workspace was found: it fails alike for every address, so saying so gives nothing away. */
class NobodyAsked extends CannotSay {}
const homeOf = async (controlPlane, ask) => {
  try {
    return await controlPlane.shareHome(ask);
  } catch {
    throw new NobodyAsked();
  }
};

const text = (value, max) => typeof value === "string" && value !== "" && value.length <= max && !value.includes("\0");
const gone = () => new Response(null, { status: 404, headers: { ...PRIVATE, "Access-Control-Allow-Origin": "*" } });

async function bodyOf(request) {
  const raw = await request.text();
  if (raw.length > MAX_BODY) return null;
  try {
    const body = JSON.parse(raw);
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body : null;
  } catch {
    return null;
  }
}

/* -------------------------------- finding --------------------------------- */

/** `{workspaceId, by}`: the workspace a token's link is in and how to ask it, or null where nobody holds one. */
async function byToken(env, controlPlane, token) {
  const parsed = parseShareToken(token);
  if (parsed === null) return null;
  const made = parsed.format === "object";
  const home = await shareTokenHome(token, (hash) => shareIndexClient(env, hash));
  if (home !== null) return { workspaceId: home.workspaceId, by: { tokenHash: home.tokenHash }, made };
  // An older link whose workspace has not been asked about any yet: the control plane made it, and knows whose it is.
  const { workspaceId } = await homeOf(controlPlane, { token });
  return workspaceId === null ? null : { workspaceId, by: { tokenHash: await shareTokenHash(token) } };
}

/** The same for `@handle/slug`, or `{website: {title}}` where a page of the workspace's website owns the address. */
async function byName(controlPlane, { handle, slug, routePath }) {
  if (!text(handle, 64) || !HANDLE.test(handle) || !text(slug, 200)) return null;
  const home = await homeOf(controlPlane, { handle, slug, ...(text(routePath, 1024) ? { routePath } : {}) });
  if (home.website !== null) return { website: home.website };
  return home.workspaceId === null || home.slug === null ? null : { workspaceId: home.workspaceId, by: { slug: home.slug } };
}

const found = async (env, controlPlane, body) => (body.token === undefined ? await byName(controlPlane, body) : await byToken(env, controlPlane, body.token));

const NEVER = { view: null, card: null };

/** Asks the workspace's object, which says `served: false` where it can't judge. */
async function asked(env, home, op, request) {
  const object = workspaceClient(env, home.workspaceId);
  const answer = object === null ? null : await object.shareLinks[op](request);
  // An object that never held links made no token, so one that names it is made up: no link, not an outage.
  if (answer?.served === false && answer.held === false && home.made === true) return NEVER;
  if (answer?.served !== true) throw new CannotSay();
  return answer;
}

/* --------------------------------- opening -------------------------------- */

/** Whoever is signed in, or null for nobody. A sign-in that no longer holds is refused, so the app renews it and asks again. */
async function readerOf(request, controlPlane) {
  if (request.headers.get("Authorization") === null) return null;
  const session = await resolvePresentedSession(request, { pathToken: null, path: "/share/open", slug: null, controlPlane }).catch((error) => {
    throw error?.unverified === true ? new CannotSay() : error;
  });
  if (session.actorClientId !== CONSOLE_CLIENT_ID || !text(session.actorUserId, 64)) throw new SessionRefusal(403, "forbidden", "Only the app opens a share link as somebody.");
  return session;
}

/** What `home`'s link opens for `session`'s person, or for nobody in particular. */
async function viewOf(env, controlPlane, home, session, path) {
  const ask = { ...home.by, ...(path === undefined ? {} : { path }) };
  if (session === null) return (await asked(env, home, "open", ask)).view;
  const userId = session.actorUserId;
  const { view } = await asked(env, home, "open", { ...ask, userId });
  if (view !== null) return view;
  // A link made for an address nobody held then opens for whoever confirmed it since: accounts say who that is.
  const emails = await controlPlane.readerEmails(session.accessToken);
  return emails.length === 0 ? null : (await asked(env, home, "open", { ...ask, userId, emails })).view;
}

async function open(request, env, body, controlPlane) {
  if (body.path !== undefined && !text(body.path, 4096)) return json({ view: null }, 200, PRIVATE);
  const session = await readerOf(request, controlPlane);
  const home = await found(env, controlPlane, body);
  const view = home === null || home.website !== undefined ? null : await viewOf(env, controlPlane, home, session, body.path);
  if (view === null) return json({ view: null }, 200, PRIVATE);
  // Where the note is, for somebody who can go there: read off their own sign-in, so nobody else learns whose it is.
  const mine = view.opens === "place" || view.mayEdit === true ? (session?.workspaces ?? []).find((each) => each?.workspaceId === home.workspaceId) : undefined;
  return json({ view: { ...view, workspace: mine?.slug ?? null } }, 200, PRIVATE);
}

/** A picture the opened note shows: read only once the link opened that note, and it names the picture. */
async function picture(request, env, body, controlPlane) {
  const ref = imageRefFor(body.leaf);
  if (ref === null || ref.leaf !== body.leaf || (body.path !== undefined && !text(body.path, 4096))) return gone();
  const session = await readerOf(request, controlPlane);
  const home = await found(env, controlPlane, body);
  const view = home === null || home.website !== undefined ? null : await viewOf(env, controlPlane, home, session, body.path);
  if (view?.opens !== "content" || view.kind !== "note" || !published.publishedImageLeaves(view.text).includes(ref.leaf)) return gone();
  return await stored(env, home.workspaceId, ref);
}

async function stored(env, workspaceId, ref) {
  const { opened } = await openedForPublishedPicture(workspaceId, env);
  if (opened === null) throw new CannotSay();
  // In its turn, as a site's are: each is held whole while it is opened.
  const answer = await reading.run(async () => (await readStored(env, opened, workspaceId, ref, { ...PRIVATE, "Access-Control-Allow-Origin": "*" })) ?? gone());
  if (!answer) throw new CannotSay();
  return answer;
}

/* ---------------------------------- cards --------------------------------- */

const cardOf = async (env, home, by = home?.by) => (home === null || home.website !== undefined ? null : (await asked(env, home, "card", by)).card);
const named = (card) => shareCardNameOf(card.kind === "folder" && card.openToAnyone === false && card.children.length === 0 ? "note" : card.kind, card.title);

async function preview(_request, env, body, controlPlane) {
  const card = await cardOf(env, await byToken(env, controlPlane, body.token));
  if (card === null) return json({ title: null, openToAnyone: false, cover: null, card: null });
  return json({ title: card.title, openToAnyone: card.openToAnyone, cover: card.cover === null ? null : coverVersion(card.cover), card: named(card) });
}

const NO_NOTE = { title: null, cardToken: null, children: [], cover: null, card: null };
const NO_SHORT = { title: null, cardVersion: null, cover: false, card: null };

/** `{slug, path}`: a note's own address, `/@slug/path`. It can be guessed, so only a link the team has answers (`cardAnswer`). */
async function note(_request, env, body, controlPlane) {
  if (!text(body.slug, 64) || !HANDLE.test(body.slug) || !text(body.path, 4096)) return json(NO_NOTE);
  const { workspaceId } = await homeOf(controlPlane, { handle: body.slug });
  const card = workspaceId === null ? null : (await asked(env, { workspaceId }, "card", { path: body.path })).card;
  if (card === null) return json(NO_NOTE);
  return json({ title: card.title, cardToken: card.token ?? null, children: card.children, cover: card.cover === null ? null : coverVersion(card.cover), card: named(card) });
}

async function short(_request, env, body, controlPlane) {
  const home = await byName(controlPlane, body);
  if (home?.website !== undefined) return json({ title: home.website.title, cardVersion: null, cover: false, card: null });
  const card = await cardOf(env, home);
  if (card === null) return json(NO_SHORT);
  return json({ title: card.title, cardVersion: card.cover === null ? null : coverVersion(card.cover), cover: card.cover !== null, card: named(card) });
}

/** A linked page's cover. Every other link's picture is one of the edge's own. */
async function cover(_request, env, body, controlPlane) {
  const home = await found(env, controlPlane, body);
  const leaf = (await cardOf(env, home))?.cover ?? null;
  const ref = leaf === null ? null : imageRefFor(leaf);
  return ref === null ? gone() : await stored(env, home.workspaceId, ref);
}

const ROUTES = new Map([
  ["/share/open", open],
  ["/share/picture", picture],
  ["/share/preview", preview],
  ["/share/note", note],
  ["/share/short", short],
  ["/share/card", async (request, env, body, controlPlane) => (body.token === undefined ? gone() : await cover(request, env, body, controlPlane))],
  ["/share/short/card", cover],
]);
/** What an address anybody could guess answers when nothing could say: the same as for one that is nobody's. */
const GUESSED = new Map([
  ["/share/note", () => json(NO_NOTE)],
  ["/share/short", () => json(NO_SHORT)],
  ["/share/short/card", gone],
]);
export const SHARE_PATHS = new Set(ROUTES.keys());

export async function handleShareLinks(request, env, path, deps = {}) {
  if (request.method === "OPTIONS") return corsResponse();
  if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
  const body = await bodyOf(request);
  if (body === null) return json({ error: "bad_request" }, 400, PRIVATE);
  try {
    return await ROUTES.get(path)(request, env, body, deps.controlPlane ?? createControlPlane(env));
  } catch (error) {
    if (error instanceof SessionRefusal) return json({ error: "unauthorized" }, error.status === 403 ? 403 : 401, PRIVATE);
    console.log(JSON.stringify({ event: "share_link_not_answered", path, reason: error instanceof CannotSay ? "not_served" : String(error?.name ?? "Error") }));
    return (error instanceof NobodyAsked ? null : GUESSED.get(path)?.()) ?? json({ error: "unavailable" }, 503, PRIVATE);
  }
}
