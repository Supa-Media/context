/**
 * `data_sync` (`manage` action `data_sync`): starts, or restarts, a "Fetch from a URL" source's hourly sync, or reads how
 * its last runs went. The app's `POST /files/data-sync` does the same for the console (`data/sync/route.js`); both share
 * the steps in `data/sync/arm.js`, so the two cannot disagree about who may arm or what a refusal says.
 *
 * Who may do what, all checked before anything is read or any object is asked:
 * - **Group chats are refused** (`context_texts_group`): a source is a person's own step, from their own chat with Tex.
 * - **Arming is an owner's or editor's, with write**, acting for themselves (`session.actorUserId` is who the run is
 *   recorded as). A member, a guest or a read-only grant gets the same words and nothing reaches the object.
 * - **An untrusted turn cannot arm**: when this turn's egress ledger is marked untrusted (it read a page or an email's
 *   words), arming is refused before anything is read; status still answers. The app's route is unaffected.
 * - **The source is judged as this person reads it**: its about.md must be a note they can read. Anything they cannot
 *   read answers exactly as what is not there.
 * - **The bots' server source** (`source: server`) is armed here too: it reads nothing but minutes of this workspace's own.
 * - **Usage and agent mail sources** are started on their page in the app (their arming has its own owner rules there).
 *
 * `session` is the routed caller's: the person's session in the workspace the call addressed (`tools/session.js`), never
 * the connection's own when the call named another workspace. The tool never takes a workspace from its arguments.
 */

import { ARM_REFUSED, armServerSource, armUrlSource, mayArm, readSources, sourcesStatus } from "../data/sync/arm.js";
import { dataSyncStub } from "../data/sync/object.js";
import { isMailAbout } from "../data/sync/runMail.js";
import { isServerAbout } from "../data/sync/runServer.js";
import { isUsageAbout } from "../data/sync/runUsage.js";
import { normalizePath } from "../notes/paths.js";
import { objectReader } from "../store/objectLookup.js";
import { toolError, toolText } from "./results.js";

const GROUP_CHAT_CLIENT = "context_texts_group";
const MAX_STATUS = 50;
const MAX_LENGTH = 1024;
const UNAVAILABLE = "Sync is unavailable just now; try again in a minute.";
const NOT_HERE = "That source isn't here.";
const NO_WORKSPACE = "This call names no workspace to sync a source in.";
const NOT_FROM_GROUP =
  "A source is started from a person's own chat with Tex, not a group chat: ask them to text Tex directly, or press Sync now on its page in the Context app.";
const ONLY_URL =
  "Only a Fetch from a URL source or the bots' server can be started from here; Context usage and agent mail sources are started on their page in the Context app.";
const UNTRUSTED_TURN =
  "This turn read something untrusted, so it can't start a source's sync. Press Sync now on the source's page in the Context app, or ask again in a new turn that hasn't.";

/** A path a caller sent, as the app's route reads one: a string of at most 1024 characters with no NUL, normalised. */
function pathOf(value) {
  return typeof value === "string" && value.length <= MAX_LENGTH && !value.includes("\0") ? normalizePath(value) : null;
}

/** The arguments as `{op, abouts}`, or `{error}` with a plain sentence saying what is wrong. */
function parseArgs(args) {
  if (args?.op !== "arm" && args?.op !== "status") return { error: "op must be arm, to start a source's hourly sync, or status, to read how its runs went." };
  if (args.op === "arm") {
    const about = pathOf(args.about);
    return about === null ? { error: "about must be the path of one source's about.md, as one string, for op arm." } : { op: "arm", abouts: [about] };
  }
  const list = typeof args.about === "string" ? [args.about] : args.about;
  if (!Array.isArray(list) || list.length === 0 || list.length > MAX_STATUS) {
    return { error: `about must be one path, or a list of 1 to ${MAX_STATUS} paths, for op status.` };
  }
  const paths = list.map(pathOf);
  if (!paths.every((path) => path !== null)) return { error: "every about must be the path of a source's about.md, as a string." };
  return { op: "status", abouts: [...new Set(paths)] };
}

/** One sentence for the last run, from the sync object's `last`: its outcome, and its rows or what it said. */
function lastRunWords(last) {
  if (!last || typeof last.outcome !== "string") return null;
  if (last.outcome === "ok") {
    const rows = Number.isFinite(last.rows) ? `, ${last.rows} ${last.rows === 1 ? "row" : "rows"}` : "";
    return `Last run: ok${rows}.`;
  }
  const said = typeof last.said === "string" && last.said !== "" ? `: ${last.said.replace(/\.$/, "")}` : "";
  return `Last run: ${last.outcome}${said}.`;
}

/**
 * `toolDataSync(store, args, session)`. `store` is the store the call was routed to: its `env` holds `DATA_SYNC`, and
 * its `objectReading` says who reads the workspace's object. Returns a tool result.
 */
export async function toolDataSync(store, args = {}, session = null) {
  if (typeof session?.workspaceId !== "string" || session.workspaceId === "") return toolError(NO_WORKSPACE);
  if (session.actorClientId === GROUP_CHAT_CLIENT) return toolError(NOT_FROM_GROUP);
  const asked = parseArgs(args ?? {});
  if (asked.error) return toolError(asked.error);
  // Before anything is read, so a call that may not arm never reaches the object.
  if (asked.op === "arm" && !mayArm(session)) return toolError(ARM_REFUSED);
  // An injected turn could write an about.md whose public address carries data in its query and arm it hourly, so a
  // turn whose egress ledger is marked untrusted may not arm (status stays open). The app's route is a person's press,
  // not a model turn, so the check lives here and not in `arm.js`. A missing ledger is trusted.
  if (asked.op === "arm" && session.egress?.ledger?.untrusted === true) return toolError(UNTRUSTED_TURN);

  const stub = dataSyncStub(store?.env, session.workspaceId);
  if (stub === null) return toolError("This deployment doesn't sync sources.");
  const reading = store?.objectReading ?? null;
  const reader = reading === null ? null : objectReader(reading);
  if (reader === null) return toolError("This workspace's notes haven't moved to their new home yet, so it can't sync from a URL.");

  if (asked.op === "arm") {
    let found;
    try {
      found = await readSources(reader, asked.abouts, { withBody: true });
    } catch {
      found = null;
    }
    if (found === null) return toolError(UNAVAILABLE);
    const row = found.rows[0];
    if (!row) return toolError(NOT_HERE);
    const text = row.body?.text;
    if (typeof text !== "string") return toolError(UNAVAILABLE);
    if (isUsageAbout(text) || isMailAbout(text)) return toolError(ONLY_URL);
    const armed = isServerAbout(text) ? await armServerSource(stub, session, row) : await armUrlSource(stub, session, row, text);
    if (armed.status !== 200) return toolError(armed.body.message ?? UNAVAILABLE);
    const { about, last } = armed.body;
    const words = [`Started syncing ${about} hourly.`, lastRunWords(last)].filter((part) => part !== null).join(" ");
    return { ...toolText(words), structuredContent: { about, armed: armed.body.armed, last } };
  }

  let found;
  try {
    found = await readSources(reader, asked.abouts, { kind: "url" });
  } catch {
    found = null;
  }
  if (found === null) return toolError(UNAVAILABLE);
  const answered = await sourcesStatus(stub, session, found, "url");
  if (answered.status !== 200) return toolError(UNAVAILABLE);
  const { sources } = answered.body;
  if (sources.length === 0) return toolText("None of those sources is here.");
  const lines = sources.map((source) => `${source.about}: ${source.line ?? "Not synced yet"}`);
  return { ...toolText(lines.join("\n")), structuredContent: { sources } };
}
