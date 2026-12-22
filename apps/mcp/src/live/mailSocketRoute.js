/**
 * `GET /presence/mail` — Agent Mail's live update, kept by the workspace's object (`workspaceStore/mailRows/live.js`,
 * SUPA-292). It authorizes as `/presence/tree` does (`treeRoute.js`): a one-use ticket, the session it resolves to,
 * and a reader the object judges again on every frame it sends.
 *
 * The base holds only the route. Until the live update lands it answers 404, as a gateway without it does, and the
 * page asks every two minutes as it did before.
 */

export { MAIL_SOCKET_PATH } from "../../../../packages/shared/src/mailFrames.cjs";

export async function handleMailSocket(_request, _env, _context) {
  return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } });
}
