/**
 * WHO A TEX CALL SENDS NOTE MAIL AS, OVER THE BINDING (`tools/notes/mail.js`, `texMcpDoor.js`).
 *
 * In-process, Tex's turn marks the gateway's own store: `store.mailTurn` is `{ role: "tex" }` on a texted, group or
 * routine turn, `{ role: "job", job }` on a job's (Tex's `gateway/agent/texEntryPoint/readTheText.js`,
 * `agent/jobNote.js`), and null otherwise. The mail tool reads it: only role "tex" may interrupt an agent
 * (`mailGuard`), and a job's mail joins and sends as that job. Over the `CONTEXT_MCP` binding each call opens a store
 * of its own, so Tex sends the mark in `params._meta.mailTurn` (`contextMcpBinding.js`) and the door lays it here.
 *
 * The mark is a claim, so it is read strictly and decided by the grant, never by the body alone: one of the three
 * shapes exactly, and a non-null one only from a grant whose client is one Tex's own turns run under. Any other
 * client, or any other shape, is null: no MCP client can claim to be Tex, and nothing malformed reaches the mail tool.
 */

import { TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID } from "../../../../packages/shared/src/texContract/texClients.cjs";

/** A routine's own connection (`functions/lib/routines/model.ts` `ROUTINES_CLIENT_ID`): its turn is Tex's too. */
const ROUTINES_CLIENT_ID = "context_routines";

/** A job's id, as Tex's background jobs name one (`agent/background.js` `ID`, `agent/jobNote.js` `JOB_ID`). */
const JOB_ID = /^[A-Za-z0-9_-]{8,64}$/;

/** The clients whose turns `readTheText.js` marks: role "tex" on each, role "job" only on a chat's turn. */
const TEX_ROLE_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID, ROUTINES_CLIENT_ID]);
const JOB_ROLE_CLIENTS = new Set([TEXTS_CLIENT_ID, TEXTS_GROUP_CLIENT_ID]);

const plainObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;

/** The mark `meta` sends, as `session`'s grant may claim it: `{ role: "tex" }`, `{ role: "job", job }`, or null. */
export function mailTurnFromMeta(meta, session) {
  const mark = plainObject(meta) ? meta.mailTurn : null;
  if (!plainObject(mark)) return null;
  const keys = Object.keys(mark).sort().join(",");
  const client = session?.actorClientId;
  if (keys === "role" && mark.role === "tex") return TEX_ROLE_CLIENTS.has(client) ? { role: "tex" } : null;
  if (keys === "job,role" && mark.role === "job" && typeof mark.job === "string" && JOB_ID.test(mark.job)) {
    return JOB_ROLE_CLIENTS.has(client) ? { role: "job", job: mark.job } : null;
  }
  return null;
}
