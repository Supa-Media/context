/**
 * `POST /files/move-across`: the app moving a note between two workspaces when a computer keeps one of them (SUPA-544;
 * `docs/decisions/gateway-protocol/local-workspace-reach.md`, "Moving a note to or from the cloud"). It is the move an
 * agent makes with `manage move` (`tools/moves/acrossComputer.js`), by the same call, so every gate is the same.
 *
 * The body is `{from: {workspaceId, path}, to: {workspaceId, path}}`, on a grant for the
 * person's own workspace: nothing opens with a grant for one on a computer. Two in the cloud move through the control plane, and are refused here. A name that is
 * taken gets the next number, as it does there. The answer is `{ok, text}`, `text` being the tool's own words.
 */
import { callToolForSession } from "../tools/session.js";
import { readBody } from "./deviceWorkspace.js";
import { hostedOnMac } from "./ownMac.js";
import { json } from "./responses.js";

export const MOVE_ACROSS_PATH = "/files/move-across";

const CONSOLE_CLIENT_ID = "context_console";
const MAX_BODY_BYTES = 8 * 1024;
const NAMES = 9;

const isEnd = (end) => [end?.workspaceId, end?.path].every((part) => typeof part === "string" && part !== "" && part.length <= 2048);
const reply = (value, status = 200) => json(value, status, { "Cache-Control": "no-store" });

/** `(request, store, session)`, an app route (`appRoutes.js`). `call` stands in for the tools in tests. */
export async function handleMoveAcross(request, store, session, _path, _env, _ctx, call = callToolForSession) {
  if (request.method !== "POST") return reply({ error: "method_not_allowed" }, 405);
  if (session?.actorClientId !== CONSOLE_CLIENT_ID) return reply({ error: "forbidden" }, 403);
  const body = await readBody(request, MAX_BODY_BYTES);
  if (!isEnd(body?.from) || !isEnd(body?.to)) return reply({ error: "invalid_request" }, 400);
  const [from, to] = [body.from, body.to].map((end) => (session.workspaces ?? []).find((row) => row.workspaceId === end.workspaceId));
  if (!from?.slug || !to?.slug) return reply({ error: "forbidden" }, 403);
  if (from === to || ![from, to].some((row) => hostedOnMac(session, row.workspaceId))) return reply({ error: "invalid_request" }, 400);
  let answer;
  for (let next = 1; next <= NAMES; next += 1) {
    answer = await call({
      name: "move_note",
      arguments: {
        source: body.from.path, source_context: `@${from.slug}`,
        destination: next === 1 ? body.to.path : body.to.path.replace(/(\.[^./]+)$/, ` ${next}$1`), destination_context: `@${to.slug}`,
      },
    }, store, session);
    // Said before anything is copied, so asking again with another name moves it once.
    if (answer?.isError !== true || !answer.content[0].text.startsWith("conflict: destination already exists")) break;
  }
  return reply({ ok: answer?.isError !== true, text: answer.content[0].text });
}
