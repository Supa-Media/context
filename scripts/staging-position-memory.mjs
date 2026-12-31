/**
 * The pure half of `staging-position-memory-live.mjs` (SUPA-235): the throwaway positions it lays out, the typed edit it
 * sends as the editor would, and how it reads the answers. No network, no secrets, so `apps/mcp/test/stagingPositionMemory.test.mjs`
 * runs it in CI.
 */

/** The positions folder every chart reads (`apps/mcp/src/organization/positionPaths.js`). */
export const POSITIONS_ROOT = "organization/positions";
/** The refusal code the app's live editor and whole-note save answer for a position's record (`positionMemorySave.js`). */
export const POSITION_READ_ONLY = "POSITION_READ_ONLY";

const RUN = /^[a-z0-9]{4,16}$/;

/**
 * The two throwaway positions one run lays out: `held`, whose holder is the editor under test (Beta), and `other`,
 * held by someone else (Gamma), so the editor acts for one and not the other. Each has a lesson and a handover sheet.
 */
export function runLayout(run) {
  if (!RUN.test(run)) throw new Error("A run id is 4 to 16 lowercase letters and digits.");
  const seat = (role) => {
    const slug = `qa235-${run}-${role}`;
    const folder = `${POSITIONS_ROOT}/${slug}`;
    return { slug, folder, note: `${folder}/about.md`, lesson: `${folder}/lessons/probe.md`, sheet: `${folder}/handovers/log.csv` };
  };
  return { held: seat("held"), other: seat("other"), marker: `typed-${run}` };
}

/** A person-held position note: `kind: human` and `actor` the holder's account, as `positionsFromNotes.js` reads it. */
export function positionNote({ title, actor }) {
  if (typeof actor !== "string" || !/^[A-Za-z0-9_|-]{1,128}$/.test(actor)) throw new Error("A holder's account id is required.");
  return ["---", `title: ${JSON.stringify(title)}`, "kind: human", `actor: ${JSON.stringify(actor)}`, "---", "", `# ${title}`, "", "A throwaway position for SUPA-235's staging check; archived at the end of the run.", ""].join("\n");
}

export const LESSON_LINE = "Confirm the rollback check before the release.";
export const lessonNote = () => ["---", "title: Probe lesson", "---", "", "# Probe lesson", "", LESSON_LINE, ""].join("\n");
export const SHEET = "id:text\nseed\n";

/** The account id in a Convex Auth JWT (`sub` is `<userId>|<sessionId>`), never logged. */
export function userIdOfJwt(token) {
  const part = typeof token === "string" ? token.split(".")[1] : null;
  if (!part) throw new Error("No sign-in token.");
  const claims = JSON.parse(Buffer.from(part.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  const userId = String(claims.sub ?? "").split("|")[0];
  if (!userId) throw new Error("The sign-in token names no account.");
  return userId;
}

/**
 * A Yjs update that types `typed` at the end of the line holding `after` in the note `snapshot` (base64 state from
 * `/collaboration`), as the live editor sends one: only the change, against the exact document it read.
 */
export function typedUpdate(Y, snapshot, after, typed) {
  const doc = new Y.Doc({ gc: false });
  Y.applyUpdate(doc, Buffer.from(snapshot, "base64"));
  const before = Y.encodeStateVector(doc);
  const text = doc.getText("note");
  const current = text.toString();
  const at = current.indexOf(after);
  if (at < 0) throw new Error("The line to type after is not in the note.");
  text.insert(at + after.length, typed);
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString("base64");
}

/** `written_by:` and `position:` from a note's front matter, or nulls. */
export function signatureOf(text) {
  const head = typeof text === "string" ? /^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "" : "";
  const value = (key) => new RegExp(`^${key}:[ \\t]*"?([^"\\r\\n]*)"?[ \\t]*$`, "m").exec(head)?.[1] ?? null;
  return { writtenBy: value("written_by"), position: value("position") };
}

/**
 * Whether `text` is signed for the position `slug` (its `pos-N` once numbered, else the slug) by the holder `actor`:
 * the gateway writes `written_by: "<actor> for <position>"` (`positionMemory.js` `memoryAccess`).
 */
export function signedBy(text, actor) {
  const { writtenBy, position } = signatureOf(text);
  if (!writtenBy || !position) return false;
  return writtenBy === `${actor} for ${position}`;
}

/** What a refusal answered, for the log: status and code, never the body's other words. */
export function refusalOf(status, body) {
  return { status, code: body && typeof body === "object" && typeof body.code === "string" ? body.code : null, error: body?.error ?? null };
}

/** The gateway's origin for a staging MCP endpoint, refusing any other host. */
export function stagingGateway(endpoint) {
  const url = new URL(endpoint);
  if (url.hostname !== "mcp-staging.context.lc") throw new Error("Only staging's gateway.");
  return url.origin;
}
