// The worlds whose people live in a stubbed control plane sign in through its `/gateway/session`, which the real one
// no longer has: who a token is, is its person's object's answer (`src/controlPlane/tokenSession.js`). Import this and a
// token that names no object is asked there. A test of who may sign in uses a real person object instead
// (`personObject.test.mjs`).
import { sha256Hex } from "../src/controlPlane.js";
import { createTransport } from "../src/controlPlane/client.js";
import { answerForTests } from "../src/controlPlane/tokenSession.js";
import { randomToken } from "../src/oauth/responses.js";

/** A pair no object holds: the kind every connection had before people lived in their objects. */
const pair = () => ({ accessToken: `cat_${randomToken(32)}`, refreshToken: `crt_${randomToken(32)}` });

/** The stub's own routes for a pair, which the real control plane no longer has. */
const stub = (env) => createTransport(env, (...args) => globalThis.fetch(...args)).post;

answerForTests({
  session: async (accessToken, { post, required, transport }) =>
    required(await post("/gateway/session", { accessToken, ...(transport?.kind === "path" ? { transport: "path", route: transport.route } : {}) }), "session"),
  async exchange({ env, authorization, clientId, scopes, expiresAt }) {
    const made = pair();
    await stub(env)("/gateway/grants/create", {
      workspaceId: authorization.workspaceId,
      userId: authorization.userId,
      clientId,
      scopes,
      hashedRefreshToken: await sha256Hex(made.refreshToken),
      hashedAccessToken: await sha256Hex(made.accessToken),
      accessTokenExpiresAt: expiresAt,
    });
    return made;
  },
  async refresh({ env, presented, clientId, scopes, expiresAt }) {
    const made = pair();
    const { grant } = await stub(env)("/gateway/grants/rotate", {
      refreshToken: presented,
      clientId,
      newHashedRefreshToken: await sha256Hex(made.refreshToken),
      newHashedAccessToken: await sha256Hex(made.accessToken),
      accessTokenExpiresAt: expiresAt,
      scopes,
    });
    return grant ? { ...made, grant } : null;
  },
});
