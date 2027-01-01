/**
 * Who a token is. A token names its person's object (`workspaceStore/access.js`), which holds the one copy of that
 * connection and answers it: the control plane keeps no list of its own. A token that names none is nobody's.
 *
 * Most gateway tests run a world whose people live in a stub, not in objects, and sign in through it
 * (`test/stubSessions.mjs`, and `test/hostingServer.mjs` its own; `test/tokenSession.test.mjs` holds that).
 */
import { parseToken } from "../workspaceStore/access.js";

let forTests = null;

/**
 * Tests only: who answers a token that names no object (`session`), and who makes and renews one (`exchange`, `refresh`,
 * for `oauth/token.js`). Returns the way back.
 */
export function answerForTests(answer) {
  const before = forTests;
  forTests = answer;
  return () => void (forTests = before);
}

/** The stubbed world a test signs its people in through, or null: always null in the Worker. */
export const stubWorld = () => forTests;

/**
 * The session `fromObject` holds for this token, or null.
 *
 * @param {string} accessToken the bearer token exactly as presented
 * @param {(parsed: {personalWorkspaceId: string}) => Promise<object|null>} fromObject asks the person's object
 * @param {{post: Function, required: Function, transport: object|null}} caller handed to a test's answer, and to nothing else
 */
export async function sessionOfToken(accessToken, fromObject, caller) {
  const parsed = parseToken(accessToken);
  // A refresh token is never an access token, whichever door it came through.
  if (parsed?.kind === "refresh") return null;
  if (parsed?.format === "object") return await fromObject(parsed);
  return forTests === null ? null : await forTests.session(accessToken, caller);
}
