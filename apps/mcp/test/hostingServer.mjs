// The gateway a server of somebody's own signs in to and moves a workspace against: the real sign-in handlers, the real
// hosting route and the real workspace object, on this computer's own loopback. The control plane is a stand-in that
// keeps clients, requests, codes and grants. Run by `apps/machine-runner/src/host/tests.rs`; `/test/*` is the owner in
// the app and what the test looks at.
import { createServer } from "node:http";
import { handleAuthorize, handleRegister, handleRevoke, handleToken, authorizationServerMetadata, protectedResourceMetadata } from "../src/oauth.js";
import { sha256Hex } from "../src/controlPlane.js";
import { answerForTests } from "../src/controlPlane/tokenSession.js";
import { randomToken } from "../src/oauth/responses.js";
import { moving } from "./hostingMove.helpers.mjs";
import { workspaceId } from "./moveLinks.helpers.mjs";

// The object's own log lines are not answers.
console.log = console.error;
const m = await moving(JSON.parse(process.argv[2]));
const clients = new Map();
const requests = new Map();
const codes = new Map();
const grants = [];
let origin;

const controlPlane = {
  registerClient: async (client) => void clients.set(client.clientId, client),
  getClient: async (id) => clients.get(id) ?? null,
  startAuthorization: async (request) => {
    const id = `request_${String(requests.size + 1).padStart(12, "0")}`;
    requests.set(id, request);
    return { consentUrl: `${origin}/authorize?request_id=${id}` };
  },
  consumeAuthorizationCode: async (code) => {
    const found = codes.get(code) ?? null;
    codes.delete(code);
    return found;
  },
  revokeGrantAnswer: async (token) => {
    const hashed = await sha256Hex(token);
    const found = grants.filter((grant) => grant.hashedRefreshToken === hashed || grant.hashedAccessToken === hashed);
    found.forEach((grant) => (grant.live = false));
    return { revoked: found.length > 0, held: null };
  },
};

/** Its people live in no object, so this keeps the pair it hands out (`controlPlane/tokenSession.js`). */
answerForTests({
  async exchange({ clientId, scopes }) {
    const pair = { accessToken: `cat_${randomToken(32)}`, refreshToken: `crt_${randomToken(32)}` };
    grants.push({ clientId, scopes, hashedAccessToken: await sha256Hex(pair.accessToken), hashedRefreshToken: await sha256Hex(pair.refreshToken), live: true });
    return pair;
  },
  refresh: async () => null,
});

/** What the owner does in the app, and what the test asks about. */
const owner = {
  // The control plane's own half of this is `approveOwnMachineGrant`, covered by `ownMachineGrant.test.ts`.
  yes: async ({ request, scopes }) => {
    const { redirectUri, state, ...asked } = requests.get(request);
    codes.set("code_1", { ...asked, redirectUri, scope: scopes ?? asked.scope, workspaceId, userId: "owner" });
    const back = new URL(redirectUri);
    back.searchParams.set("code", "code_1");
    back.searchParams.set("state", state);
    return { asked: { scope: asked.scope, slug: asked.requestedWorkspaceSlug }, answer: back.href };
  },
  approve: async ({ move, approval }) => await m.request("approve", { move, approval }),
  cloud: async () => {
    const items = await m.listed();
    const notes = {};
    for (const item of items.filter((row) => row.kind === "note")) notes[item.path] = (await m.step({ action: "read", ids: [item.id] })).notes[0].text;
    return { notes, place: m.mark(), grants: grants.map(({ live, scopes }) => ({ live, scopes })) };
  },
};

async function answer(request, path, body) {
  const at = { origin, slug: path.match(/^\/@([^/]+)/)?.[1] ?? null };
  if (path.startsWith("/test/")) return Response.json((await owner[path.slice(6)](JSON.parse(body))) ?? null);
  if (path.includes("/.well-known/oauth-protected-resource")) return protectedResourceMetadata(origin, "team", null);
  if (path.includes("/.well-known/")) return authorizationServerMetadata(origin, origin);
  if (path === "/oauth/register") return await handleRegister(request, m.w.env, controlPlane);
  if (path === "/oauth/authorize") return await handleAuthorize(request, m.w.env, controlPlane, at);
  if (path === "/oauth/token") return await handleToken(request, m.w.env, controlPlane, at);
  if (path === "/oauth/revoke") return await handleRevoke(request, m.w.env, controlPlane);
  if (path === "/device-workspace/move" || path === "/device-workspace/host") {
    const hashed = await sha256Hex((request.headers.get("Authorization") ?? "").replace(/^Bearer /, ""));
    const grant = grants.find((row) => row.live && row.hashedAccessToken === hashed);
    if (!grant) return Response.json({ error: "invalid_token" }, { status: 401 });
    const { status, ...said } = await m.request(path.split("/").at(-1), JSON.parse(body), { clientId: grant.clientId, scopes: grant.scopes });
    return Response.json(said, { status });
  }
  return new Response(null, { status: 404 });
}

const server = createServer(async (incoming, outgoing) => {
  const chunks = [];
  for await (const chunk of incoming) chunks.push(chunk);
  const body = Buffer.concat(chunks);
  const url = new URL(incoming.url, origin);
  const request = new Request(url, { method: incoming.method, headers: incoming.headers, ...(body.length ? { body } : {}) });
  const said = await answer(request, url.pathname, body.toString()).catch((error) => Response.json({ error: String(error.stack) }, { status: 500 }));
  outgoing.writeHead(said.status, Object.fromEntries(said.headers));
  outgoing.end(Buffer.from(await said.arrayBuffer()));
});
server.listen(0, "127.0.0.1", () => {
  origin = `http://127.0.0.1:${server.address().port}`;
  process.stdout.write(`${origin}\n`);
});
// Ends with whoever started it.
process.stdin.resume().on("end", () => process.exit(0));
