/**
 * `tex_web`: A WEB SEARCH FOR A TEXTED TURN IN TEX'S OWN WORKER, MADE BY CONTEXT WITH CONTEXT'S SEARCH KEY.
 *
 * Tex searches the web on its own (owner, 2026-10-07; `Supa-Media/tex:tex/gateway/agent/search.js` says why that is
 * accepted). Tex's Worker holds no search key, so a turn run there asks Context for each search over the Tex
 * service's door, with the person's own grant token, and Context makes the call to the search provider with its own
 * key, which never leaves the gateway:
 *
 *   - Only a texting grant's (one person's, or a group chat's), as `tex_control`, or a routine's own
 *     (`context_routines`, `routineHere.js`), whose run searches the web in-process too: a model's call never reaches
 *     here (`callToolForSession` does not know the name), and no other client's token is answered.
 *   - One query per call, the same bounds Tex's own searcher holds (`MAX_QUERY_CHARS`), and the same results: words
 *     only (the provider's markup stripped), `https://` addresses only for pictures. How many searches a turn runs is
 *     Tex's (`MAX_SEARCHES_PER_TURN`); this answers one.
 *   - The query goes to the search provider and nowhere else, and is never logged here.
 *
 * The answer is data: `{ results }`, each `{ title, url, description }` for `op: "search"` and
 * `{ title, page, src, copy }` for `op: "pictures"`.
 *
 * `op: "browser_tag"` is the tag a texted turn's browser is opened by (`texContract/browserOwner.cjs`), made here with
 * this deployment's secret, which Tex's Worker never holds (`Supa-Media/tex:tex/gateway/agent/browserTag.js`): a person's
 * texting grant gets its own person's; a group chat's grant gets its own chat's, from the chat Context holds for that
 * grant (`grantChat.js`), never from the call, and never a person's; a routine's run has no browser, as in-process.
 * Nothing the call passes is read. `{ tag }`, or `{ tag: null }`.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../machines/reach.js";
import { toolError } from "./results.js";
import { ROUTINES_CLIENT_ID } from "./texTurn.js";
import { browserOwner, groupBrowserOwner } from "../../../../packages/shared/src/texContract/browserOwner.cjs";
import { grantChatOf } from "./grantChat.js";
import { HEARTBEAT_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

export const TEX_WEB_TOOL = "tex_web";

const TURN_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, ROUTINES_CLIENT_ID]);
/** The provider refuses longer queries; anything past this is not a search. */
const MAX_QUERY_CHARS = 300;
const RESULTS_PER_SEARCH = 6;
const PICTURES_PER_SEARCH = 8;
const MAX_DESCRIPTION_CHARS = 400;
const SEARCH_TIMEOUT_MS = 6_000;
const BRAVE = "https://api.search.brave.com/res/v1";
/**
 * What a turn is told when the search plan is spent (the provider's 402, Payment Required). One clean sentence, the
 * same in Tex and here (Architect, 2026-11-30): Context and Tex share one plan pool, and a spent pool is "search is
 * unavailable", never a failed turn or a status code to puzzle over.
 */
export const SEARCH_UNAVAILABLE = "Web search is unavailable right now. Say so in a few words and answer with what you know; don't retry it this turn.";

const ok = (results) => ({ content: [{ type: "text", text: JSON.stringify({ found: results.length }) }], structuredContent: { results } });

/** The provider marks matched words with tags; the answer carries the words. */
function plain(value) {
  if (typeof value !== "string") return "";
  return value
    .replace(/<[^>]{0,40}>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

/** `op: "browser_tag"` for a session already cleared as a turn's: the grant's own browser, whatever the call names. */
async function browserTag(session, env) {
  const tagged = (tag) => ({ content: [{ type: "text", text: JSON.stringify({ tag: tag !== null }) }], structuredContent: { tag } });
  if (session.actorClientId === TEXTS_CLIENT_ID) return tagged(await browserOwner(env, session.actorUserId).catch(() => null));
  if (session.actorClientId !== TEXTS_GROUP_CLIENT_ID) return tagged(null);
  const chat = await grantChatOf(env, session).catch(() => null);
  return tagged(chat === null ? null : await groupBrowserOwner(env, chat).catch(() => null));
}

const https = (value) => (typeof value === "string" && value.startsWith("https://") ? value : "");

/**
 * One search. `door.env` is the gateway's env as the `TexMcp` binding hands it (`http/texMcpDoor.js`); `fetchImpl` is
 * a seam for tests.
 */
export async function texWebAction(args, session, door = {}, { fetchImpl = globalThis.fetch } = {}) {
  const op = args?.op;
  // A check-in's web is search only, as in-process (`heartbeat.js` `checkInWeb`): no pictures, no browser.
  const checkIn = session?.actorClientId === HEARTBEAT_CLIENT_ID;
  if (checkIn && op !== "search") return toolError(`A check-in's ${TEX_WEB_TOOL} searches only: pass op "search" and query.`);
  if (!checkIn && !TURN_CLIENTS.has(session?.actorClientId)) return toolError(`${TEX_WEB_TOOL} answers a texting grant's own turn only: call it with the token the text came with.`);
  if (op === "browser_tag") return browserTag(session, door?.env ?? null);
  if (op !== "search" && op !== "pictures") return toolError('Pass op "search" or "pictures", and query.');
  const query = typeof args?.query === "string" ? args.query.replace(/\s+/g, " ").trim() : "";
  if (query === "" || query.length > MAX_QUERY_CHARS) return toolError(`Pass query: a search of 1 to ${MAX_QUERY_CHARS} characters.`);
  const key = door?.env?.BRAVE_SEARCH_API_KEY;
  if (typeof key !== "string" || key.trim() === "") return toolError("This deployment has no web search. Answer without one.");
  const url = new URL(`${BRAVE}/${op === "search" ? "web" : "images"}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("count", String(op === "search" ? RESULTS_PER_SEARCH : PICTURES_PER_SEARCH));
  url.searchParams.set("safesearch", op === "search" ? "moderate" : "strict");
  let response;
  try {
    // The key goes in a header, never in the address: addresses are logged.
    response = await fetchImpl(url.toString(), { headers: { accept: "application/json", "x-subscription-token": key.trim() }, signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
  } catch {
    return toolError("The search did not answer. Try once more, or answer with what you have.");
  }
  if (response.status === 402) return toolError(SEARCH_UNAVAILABLE);
  if (!response.ok) return toolError(`The search was refused (${response.status}). Answer with what you have.`);
  const body = await response.json().catch(() => null);
  if (op === "search") {
    const results = Array.isArray(body?.web?.results) ? body.web.results : [];
    return ok(
      results
        .map((result) => ({ title: plain(result?.title), url: typeof result?.url === "string" ? result.url : "", description: plain(result?.description).slice(0, MAX_DESCRIPTION_CHARS) }))
        .filter((result) => result.url !== "")
        .slice(0, RESULTS_PER_SEARCH),
    );
  }
  return ok(
    (Array.isArray(body?.results) ? body.results : [])
      .map((result) => ({ title: plain(result?.title).slice(0, 120), page: https(result?.url), src: https(result?.properties?.url) || https(result?.thumbnail?.src), copy: https(result?.thumbnail?.src) }))
      .filter((result) => result.src !== "")
      .slice(0, PICTURES_PER_SEARCH),
  );
}
