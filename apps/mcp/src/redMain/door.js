/**
 * The red-main mail's door (docs/decisions/testing/red-main-mail.md): when the full run on main fails, main's own
 * `revert-red-main.yml` posts here, and the gateway mails the bots that must act. Approved with conditions by Torvalds
 * on 2026-12-25 (SUPA-412).
 *
 *   POST /internal/red-main/notice  { kind, run, green, suspects }
 *
 * - **Who may call:** a GitHub-signed run token (`search/testSet/oidc.js` `verifyRun`) with this door's own audience,
 *   from that workflow on main and nothing else, each token once. There is no secret.
 * - **What it may say:** a kind, run ids and commit ids (`notice.js` `readNotice`). The gateway writes every word,
 *   looks up who merged (`merges.js`) and picks from a fixed list of bot positions. Unknown goes to the DevOps lead.
 * - **Once:** each run and kind is sent once (`workspaceStore/redMainIndex.js`). A try that didn't tell everyone answers
 *   503, and the next one skips each mailbox that has the notice already.
 * - **Off:** `mail: off` in the front matter of `SWITCH_NOTE`, in the workspace. It is read on every call, so turning
 *   it off needs no merge and no deploy.
 *
 * Only a deployment with `CONTEXT_RED_MAIN_MAIL = "on"` has this door at all; that is production.
 */

import { frontMatterFields } from "../data/sync/about.js";
import { appendRoutedLine, THERE } from "../data/sync/bugRouting.js";
import { ownerReader } from "../data/sync/runApp.js";
import { openStoreFor } from "../data/sync/runParts.js";
import { KeysUnread, REPOSITORY, Refused, githubKeys, verifyRun } from "../search/testSet/oidc.js";
import { workspaceClient } from "../workspaceStore/api.js";
import { RED_MAIN_SENDER } from "../workspaceStore/redMainBoxes.js";
import { redMainIndex } from "../workspaceStore/redMainIndex.js";
import { mergesOf } from "./merges.js";
import { DEVOPS_LEAD, KINDS, noticeText, noticeTopic, positionsFor, readNotice } from "./notice.js";

export const RED_MAIN_PATH = "/internal/red-main/notice";
export const RED_MAIN_AUDIENCE = "context-red-main";
export const RED_MAIN_WORKFLOW = `${REPOSITORY}/.github/workflows/revert-red-main.yml@refs/heads/main`;
/** The off switch: anyone who can edit this team note can turn the mail off, and on again. */
export const SWITCH_NOTE = "organization/policies/devops/red-main-mail.md";
const NOTE_TITLE = "# Mail about a red main\n";
const MAX_BODY_BYTES = 4096;

const json = (value, status = 200) => Response.json(value, { status, headers: { "cache-control": "no-store" } });
const LATER = "nothing was sent; try again";
const UNFINISHED = "not everyone was told yet; try again";

/** `true`, `false`, or null when it can't be read. A note that isn't there leaves the mail on. */
async function switchedOn(client, reader) {
  try {
    const row = (await client.rows.lookup({ paths: [SWITCH_NOTE], withBody: true, ...reader }))?.rows?.[0];
    if (!row) return null;
    if (row.found !== true) return true;
    return typeof row.body?.text === "string" ? !/^off\b/i.test(String(frontMatterFields(row.body.text).mail ?? "").trim()) : null;
  } catch {
    return null;
  }
}

/** The body as JSON, or null for one too long or not JSON. */
async function bodyOf(request) {
  try {
    const text = await request.text();
    return text.length > MAX_BODY_BYTES ? null : JSON.parse(text);
  } catch {
    return null;
  }
}

/** `deps` stands in for GitHub's keys, GitHub's API, the clock and the bucket in tests. */
export async function handleRedMain(request, env, { keys = githubKeys, fetcher = fetch, now = Date.now, openStore, controlPlane } = {}) {
  if (env?.CONTEXT_RED_MAIN_MAIL !== "on") return json({ error: "not_found" }, 404);
  if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);
  const at = now();
  let claims;
  try {
    claims = await verifyRun(request.headers.get("authorization"), { audience: RED_MAIN_AUDIENCE, workflow: RED_MAIN_WORKFLOW, keys, now: at });
    if (typeof claims.jti !== "string" || claims.jti === "") throw new Refused("the token has no id");
  } catch (error) {
    if (error instanceof KeysUnread) return json({ error: `${error.message}; ${LATER}` }, 503);
    if (error instanceof Refused) return json({ error: error.message }, 401);
    throw error;
  }
  const notice = readNotice(await bodyOf(request));
  if (notice.problem) return json({ error: notice.problem }, 400);
  const { kind, run, green, suspects } = notice;
  if (claims.event_name !== KINDS[kind].event) return json({ error: `a ${kind} notice is not this event's to send` }, 403);

  const index = redMainIndex(env);
  if (index === null) return json({ error: `no store here; ${LATER}` }, 503);
  if (!(await index.spend({ token: claims.jti, until: claims.exp * 1000, now: at }))) return json({ error: "this token was used already" }, 401);

  const home = await index.home();
  if (home === null) return json({ error: `no workspace yet; ${LATER} after the next hourly usage run` }, 503);
  const client = workspaceClient(env, home.workspaceId);
  const owner = await ownerReader(client, home.userId);
  if (owner.result) return json({ error: `no owner to act for; ${LATER}` }, 503);
  const { reader } = owner;
  const on = await switchedOn(client, reader);
  if (on === null) return json({ error: `the off switch can't be read; ${LATER}` }, 503);
  if (!on) return json({ sent: 0, off: true });

  const claim = await index.claim({ run, kind, now: at });
  if (claim === "sent") return json({ sent: 0, already: true });
  // Another try is under way, or died part way: the caller asks again, and after `CLAIM_MS` that try can take it over.
  if (claim !== "yours") return json({ error: UNFINISHED }, 503);
  let result = { count: 0, complete: false };
  try {
    result = await send();
    if (result.complete) await index.done({ run, kind });
  } catch {
    result.complete = false;
  }
  if (!result.complete) await index.release({ run, kind }).catch(() => {});
  console.log(JSON.stringify({ event: "red_main_mail", kind, sent: result.count, complete: result.complete }));
  if (!result.complete) return json({ error: UNFINISHED }, 503);
  return json(result.count > 0 ? { sent: result.count } : { sent: 0, already: true });

  /** `count` is the lines written now; `complete` is whether everyone who must hear has, now or in an earlier try. */
  async function send() {
    const found = await mergesOf(env, suspects, { workspaceId: home.workspaceId, drill: KINDS[kind].drill, fetcher });
    const boxes = (await client.redMain.boxes({ positions: [...new Set([DEVOPS_LEAD, ...positionsFor(kind, found)])] }))?.boxes ?? {};
    // A bot in two positions has one mailbox and hears once, so its merges go under one of them: the lead's, if it is that.
    const shared = (position) => Object.keys(boxes).sort((a) => (a === DEVOPS_LEAD ? -1 : 0)).find((each) => boxes[position] && boxes[each]?.path === boxes[position].path) ?? position;
    const merges = found.map((merge) => ({ ...merge, position: shared(merge.position) }));
    const wanted = positionsFor(kind, merges);
    const opened = await openStoreFor({ env, ...(openStore ? { openStore } : {}), ...(controlPlane ? { controlPlane } : {}) }, home.workspaceId, home.userId);
    if (opened.result) return { count: 0, complete: false };
    const missed = [];
    let count = 0;
    let line = 0;
    /** Whether `position` has the notice. One failed write is tried again: the mailbox shows if the first one landed. */
    const tell = async (position) => {
      const box = boxes[position];
      if (!box) return false;
      const text = noticeText({ kind, run, green, merges, position, missed });
      const written = new Date(at + line++).toISOString();
      const put = async () =>
        await appendRoutedLine({
          client,
          store: opened.store,
          workspaceId: home.workspaceId,
          armedBy: home.userId,
          reader,
          line: { path: box.path, to: box.to, from: RED_MAIN_SENDER, mailKind: "ask", at: written, text, once: noticeTopic({ kind, run }) },
          now: at,
          title: NOTE_TITLE,
        });
      const wrote = (await put()) || (await put());
      if (wrote && wrote !== THERE) count += 1;
      return Boolean(wrote);
    };
    for (const position of wanted) if (position !== DEVOPS_LEAD && !(await tell(position))) missed.push(position);
    // The DevOps lead hears what nobody else could be told, last, so a missed bot is known by then.
    const complete = wanted.includes(DEVOPS_LEAD) || missed.length > 0 ? await tell(DEVOPS_LEAD) : true;
    return { count, complete };
  }
}
