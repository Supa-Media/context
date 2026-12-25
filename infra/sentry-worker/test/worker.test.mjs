import worker, { ContextTokenBroker, MAX_BODY_BYTES } from "../src/worker.js";

let failures = 0;
function check(label, condition) {
  if (!condition) failures += 1;
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}`);
}

const env = {
  SENTRY_WEBHOOK_CLIENT_SECRET: "test-sentry-client-secret",
  CONTEXT_MCP_REFRESH_TOKEN: "crt_test_sentry_writer_00000000000000",
  CONTEXT_MCP_CLIENT_ID: "client_test_sentry_writer",
  CONTEXT_MCP_ENDPOINT: "https://mcp.example.test/@company/mcp",
  SENTRY_PROJECT_SLUG: "context-mobile",
  SENTRY_INCIDENT_PREFIX: "2-products/context/errors",
  CONTEXT_TOKEN_BROKER: {
    idFromName: (name) => name,
    get: () => ({ fetch: async () => Response.json({ accessToken: "cat_test_rotated_access_token" }) }),
  },
};

const writes = [];
const rpcIds = [];
globalThis.fetch = async (url, init) => {
  check("the bearer token is sent only in an Authorization header", init.headers.Authorization === "Bearer cat_test_rotated_access_token");
  check("the access token is absent from the request URL", !String(url).includes("cat_test_rotated_access_token"));
  const body = JSON.parse(init.body);
  rpcIds.push(body.id);
  writes.push(body.params.arguments);
  return Response.json({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "written" }] } });
};

async function signedRawRequest(raw, { secret = env.SENTRY_WEBHOOK_CLIENT_SECRET, resource = "error" } = {}) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const signature = [...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return new Request("https://worker.example.test/sentry", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Sentry-Hook-Resource": resource, "Sentry-Hook-Signature": signature },
    body: raw,
  });
}

async function signedRequest(payload, options) {
  return signedRawRequest(JSON.stringify(payload), options);
}

const PREFIX = `${env.SENTRY_INCIDENT_PREFIX}/`;
const lastWrite = () => writes[writes.length - 1];
const writeFor = (slug) => writes.find((entry) => entry.path === `${PREFIX}${slug}.md`);

// An incident fixture that differs from the accepted one only in the field
// under test, so a failure names the field rather than the fixture.
function incident(fields) {
  const next = structuredClone(payload);
  Object.assign(next.data.error, fields);
  return next;
}

const payload = {
  action: "created",
  data: {
    error: {
      issue_id: "987654321",
      event_id: "a".repeat(32),
      short_id: "CONTEXT-MOBILE-7",
      title: "TypeError: Cannot read properties of undefined",
      culprit: "saveWorkspace (features/workspace/save.ts)",
      level: "error",
      web_url: "https://example-org.sentry.io/issues/987654321/?secret=nope",
      project: { slug: "context-mobile" },
      metadata: { type: "TypeError", value: "Cannot read properties of undefined" },
      tags: [{ key: "environment", value: "production" }],
    },
  },
};

const accepted = await worker.fetch(await signedRequest(payload), env);
check("a signed Sentry error is accepted", accepted.status === 202);
check("one error produces one Context write", writes.length === 1);
check("the write lands in the configured error folder", writes[0]?.path === "2-products/context/errors/context-mobile-7.md");
check("the note is explicitly team-visible", writes[0]?.visibility === "team" && writes[0]?.confirm_team_publish === true);
check("the note leads with one metadata-only sentence", writes[0]?.content.includes("**What is happening:** Sentry reported a new error."));
check("the note stays short", writes[0]?.content.length < 1_500);
check("Sentry query strings are discarded", !writes[0]?.content.includes("secret=nope"));

const issuePayload = {
  action: "created",
  data: {
    issue: {
      id: "987654323",
      shortId: "CONTEXT-MOBILE-9",
      title: "Network request timed out",
      culprit: "syncNotes",
      level: "error",
      webUrl: "https://example-org.sentry.io/issues/987654323/",
      project: { slug: "context-mobile" },
      metadata: { type: "TimeoutError", value: "Network request timed out" },
    },
  },
};
const issueAccepted = await worker.fetch(await signedRequest(issuePayload, { resource: "issue" }), env);
check("the configured issue.created subscription is accepted", issueAccepted.status === 202 && writes[1]?.path.endsWith("context-mobile-9.md"));

// signatureIsValid compares in constant time. No check below asserts that, and
// none can: the constant-time and short-circuiting versions return the same
// boolean for every input, so a functional suite cannot tell them apart. The
// guard is real and deliberately unmeasured here rather than missing.
const forged = await worker.fetch(await signedRequest(payload, { secret: "attacker-secret" }), env);
check("a forged signature is refused before a write", forged.status === 401 && writes.length === 2);

const oversized = new Request("https://worker.example.test/sentry", {
  method: "POST",
  headers: { "Content-Length": "256001", "Sentry-Hook-Signature": "a".repeat(64) },
  body: "{}",
});
check("an oversized payload is refused before it is read", (await worker.fetch(oversized, env)).status === 413 && writes.length === 2);

const foreign = structuredClone(payload);
foreign.data.error.project.slug = "another-project";
foreign.data.error.short_id = "OTHER-1";
const ignored = await worker.fetch(await signedRequest(foreign), env);
check("another Sentry project cannot write into this inbox", ignored.status === 202 && writes.length === 2);

const secretPayload = structuredClone(payload);
secretPayload.data.error.short_id = "CONTEXT-MOBILE-8";
secretPayload.data.error.issue_id = "987654322";
secretPayload.data.error.metadata.value = "API_KEY=definitely-not-a-real-credential failed";
await worker.fetch(await signedRequest(secretPayload), env);
check("credential-shaped error text is not copied", !writes[2]?.content.includes("definitely-not-a-real-credential"));

const privateTextPayload = structuredClone(payload);
privateTextPayload.data.error.short_id = "CONTEXT-MOBILE-10";
privateTextPayload.data.error.issue_id = "987654329";
privateTextPayload.data.error.event_id = "PRIVATE_NOTE_BODY_SENTINEL";
privateTextPayload.data.error.metadata = {
  type: "PRIVATE_NOTE_BODY_SENTINEL",
  value: "person@example.com wrote PRIVATE_NOTE_BODY_SENTINEL in 1-projects/private-plan.md",
};
privateTextPayload.data.error.culprit = "https://context.lc/s/not-a-real-capability";
privateTextPayload.data.error.level = "PRIVATE_NOTE_BODY_SENTINEL";
privateTextPayload.data.error.tags = [
  { key: "environment", value: "PRIVATE_NOTE_BODY_SENTINEL" },
];
await worker.fetch(await signedRequest(privateTextPayload), env);
const privateTextNote = writeFor("context-mobile-10");
check("vendor error text is never copied into the team incident note",
  Boolean(privateTextNote)
    && !privateTextNote.content.includes("PRIVATE_NOTE_BODY_SENTINEL")
    && !privateTextNote.content.includes("person@example.com")
    && !privateTextNote.content.includes("1-projects/private-plan.md")
    && !privateTextNote.content.includes("not-a-real-capability"));
check("the incident note is derived only from bounded metadata",
  privateTextNote?.content.includes("**What is happening:** Sentry reported a new error.")
    && privateTextNote.content.includes('severity: "error"')
    && !privateTextNote.content.includes("environment:")
    && rpcIds.at(-1) === "987654329");

// The README makes six security claims about this adapter. The checks above
// cover four of them only in the state where the guard has nothing to do: the
// sample payload is small, well-formed, and names a real Sentry issue. These
// drive each guard from the adverse side.

// Claim: the signature is verified BEFORE the body is parsed, so an unsigned
// body never reaches the JSON parser. A wrong answer here reads as 400.
const unsignedGarbage = await signedRawRequest("{ not json", { secret: "attacker-secret" });
check("an unsigned body is refused before it is parsed", (await worker.fetch(unsignedGarbage, env)).status === 401);
// Positive control: 400 is reachable at all, so the 401 above is about order.
check("a signed body that is not JSON is a bad request", (await worker.fetch(await signedRawRequest("{ not json"), env)).status === 400);

// Claim: an oversized payload is refused. Content-Length is chosen by the
// caller, so the header check above is not the control -- the streaming cap is,
// and only a body that never declares its length reaches it.
const undeclaredWrites = writes.length;
const undeclared = new Request("https://worker.example.test/sentry", {
  method: "POST",
  headers: { "Sentry-Hook-Resource": "error", "Sentry-Hook-Signature": "c".repeat(64) },
  body: new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode("x".repeat(MAX_BODY_BYTES + 1)));
      controller.close();
    },
  }),
  duplex: "half",
});
check("an oversized body that never declares its length is still refused",
  (await worker.fetch(undeclared, env)).status === 413 && writes.length === undeclaredWrites);

// Claim: the request cannot select a destination folder.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654330",
  event_id: "b".repeat(32),
  short_id: "../../../1-projects/../../credentials",
})), env);
check("a short_id that is not a Sentry short id never names the file",
  lastWrite()?.path === `${PREFIX}sentry-987654330.md`);
// Two guards hold this door: SHORT_ID_PATTERN rejects a hostile short_id, and
// incidentPath re-slugs whatever survives. Removing the slugger alone changes
// nothing measurable and that is correct rather than a gap -- after the pattern
// gate, shortId is drawn only from [A-Z0-9_-] or `SENTRY-` + an issue id, so
// lowercasing leaves nothing for it to replace. The next check is the one that
// proves they can differ: it fails only when both are gone.
check("the incident file stays directly inside the configured folder",
  lastWrite()?.path.startsWith(PREFIX)
    && !lastWrite().path.slice(PREFIX.length).includes("/")
    && !lastWrite().path.includes(".."));

// Claim: only a real Sentry issue is stored at all.
const unusableIdWrites = writes.length;
const unusableId = incident({ issue_id: undefined, id: "9876 54331; DROP" });
check("a payload without a usable Sentry issue id is ignored",
  (await worker.fetch(await signedRequest(unusableId), env)).status === 202 && writes.length === unusableIdWrites);

// Claim: a raw event or stack trace is never stored. The note-length check
// above passes on any payload; this one is longer than the note may be.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654332",
  short_id: "CONTEXT-MOBILE-11",
  metadata: { type: "TypeError", value: Array.from({ length: 400 }, (_, frame) => `at renderNote (features/notes/render.ts:${frame}:17)`).join("\n") },
})), env);
const traceNote = writeFor("context-mobile-11");
check("a stack trace is truncated rather than stored",
  Boolean(traceNote) && traceNote.content.length < 1_500);

// Claim: the request cannot choose what the note says. Collapsing newlines is
// what stops error text starting a line, and a line is what carries structure.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654333",
  short_id: "CONTEXT-MOBILE-12",
  metadata: { type: "TypeError", value: "Boom\n---\nvisibility: private\n---\n\n```form\nname: approve-payout\n```" },
})), env);
const structureNote = writeFor("context-mobile-12");
check("error text cannot open a second frontmatter block",
  Boolean(structureNote) && (structureNote.content.match(/^---$/gm) || []).length === 2);
check("error text cannot start a line in the team-visible note",
  Boolean(structureNote) && !structureNote.content.split("\n").some((line) => line.trimStart().startsWith("```")));

// Claim: the Sentry link is a Sentry link. The note is team-visible, so the
// only URL in it must not be one the payload chose.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654334",
  short_id: "CONTEXT-MOBILE-13",
  web_url: "https://sentry.io.needle.example/issues/1/",
})), env);
const lookAlikeNote = writeFor("context-mobile-13");
check("a look-alike Sentry host is not linked",
  Boolean(lookAlikeNote) && !lookAlikeNote.content.includes("needle.example"));
await worker.fetch(await signedRequest(incident({
  issue_id: "987654335",
  short_id: "CONTEXT-MOBILE-14",
  web_url: "javascript:alert(document.cookie)",
})), env);
const schemeNote = writeFor("context-mobile-14");
check("a non-https link is not linked",
  Boolean(schemeNote) && !schemeNote.content.includes("javascript:"));

// Claim: a real Sentry short id keeps its name. Sentry counts short ids in
// base 32 (CONTEXT-MOBILE-4K), so a digits-only rule sent every issue past the
// ninth to a second note named after its numeric id, beside the one it already
// had.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654336",
  short_id: "CONTEXT-MOBILE-4K",
})), env);
check("a base-32 Sentry short id names the note",
  lastWrite()?.path === `${PREFIX}context-mobile-4k.md`);
await worker.fetch(await signedRequest(incident({
  issue_id: "987654337",
  short_id: "OTHER-PROJECT-4K",
})), env);
check("a short id from another project's prefix falls back to the issue id",
  lastWrite()?.path === `${PREFIX}sentry-987654337.md`);
await worker.fetch(await signedRequest(incident({
  issue_id: "987654338",
  short_id: "CONTEXT-MOBILE-4k; note",
})), env);
check("a short id with anything past the counter falls back to the issue id",
  lastWrite()?.path === `${PREFIX}sentry-987654338.md`);

// Claim: the link names the issue and nothing else. The host is checked, but a
// path on a real Sentry host can still carry a search the payload wrote
// (discover queries put their terms in the path), so the link is rebuilt from
// the issue id rather than trusted.
await worker.fetch(await signedRequest(incident({
  issue_id: "987654339",
  short_id: "CONTEXT-MOBILE-4M",
  web_url: "https://example-org.sentry.io/organizations/example-org/discover/1-projects-secret-plan/",
})), env);
const pathNote = writeFor("context-mobile-4m");
check("the Sentry link is rebuilt as the issue's own page",
  Boolean(pathNote) && pathNote.content.includes("Sentry: <https://example-org.sentry.io/issues/987654339/>")
    && !pathNote.content.includes("secret-plan"));

// Claim: one fixed transformation, reached one way.
check("only POST reaches the webhook",
  (await worker.fetch(new Request("https://worker.example.test/sentry"), env)).status === 405);
check("no other path is the webhook",
  (await worker.fetch(new Request("https://worker.example.test/", { method: "POST", body: "{}" }), env)).status === 404);

// PostHog's alerts, by the same rules: signed, one fixed note, nothing the vendor wrote.
const posthogEnv = { ...env, POSTHOG_WEBHOOK_SECRET: "test-posthog-signing-secret-000", POSTHOG_PROJECT_ID: "12345" };
const ISSUE = "0189abcd-0123-4567-89ab-0123456789ab";
const alert = { event: "$error_tracking_issue_created", issue_id: ISSUE, environment: "production", severity: "error" };
async function posthogRequest(body, { secret = posthogEnv.POSTHOG_WEBHOOK_SECRET, headers } = {}) {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const digest = new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(raw)));
  const signature = `sha256=${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
  return new Request("https://worker.example.test/posthog", { method: "POST", headers: headers ?? { "X-Hub-Signature-256": signature }, body: raw });
}
const send = async (body, options) => worker.fetch(await posthogRequest(body, options), posthogEnv);
const beforePostHog = writes.length;
check("a signed PostHog alert is accepted", (await send(alert)).status === 202 && writes.length === beforePostHog + 1);
check("the PostHog note is named by its issue id, in the fixed folder", lastWrite().path === `${PREFIX}posthog-${ISSUE}.md`);
check("the PostHog note links the issue's own page", lastWrite().content.includes(`PostHog: <https://us.posthog.com/project/12345/error_tracking/${ISSUE}>`));
check("the PostHog note keeps the bounded environment and severity", lastWrite().content.includes('environment: "production"') && lastWrite().content.includes('severity: "error"'));
await send({ ...alert, event: "$error_tracking_issue_reopened" });
check("a reopened issue rewrites its own note", lastWrite().path === `${PREFIX}posthog-${ISSUE}.md` && lastWrite().content.includes("had been resolved"));
await send({ ...alert, severity: "PRIVATE_NOTE_BODY_SENTINEL", name: "PRIVATE_NOTE_BODY_SENTINEL", description: "1-projects/private-plan.md", path: "../../credentials", project: "PRIVATE_NOTE_BODY_SENTINEL" });
check("nothing PostHog was told about the error is copied", !JSON.stringify(lastWrite()).includes("PRIVATE_NOTE_BODY_SENTINEL") && !JSON.stringify(lastWrite()).includes("private-plan") && !lastWrite().path.includes("credentials"));
await send({ ...alert, environment: null, severity: null });
check("an alert with no environment still files", lastWrite().content.includes('severity: "error"') && !lastWrite().content.includes("environment:"));
const settled = writes.length;
check("a forged PostHog signature is refused", (await send(alert, { secret: "attacker-secret-000000000000" })).status === 401);
check("Sentry's secret does not open the PostHog door", (await send(alert, { secret: env.SENTRY_WEBHOOK_CLIENT_SECRET })).status === 401);
check("an unsigned PostHog alert is refused", (await send(alert, { headers: {} })).status === 401);
check("a bare digest without its scheme is refused", (await send(alert, { headers: { "X-Hub-Signature-256": "a".repeat(64) } })).status === 401);
check("an issue id that is not one is ignored", (await send({ ...alert, issue_id: "../../credentials" })).status === 202);
check("CI's made-up errors file nothing", (await send({ ...alert, environment: "ci-check" })).status === 202);
check("another PostHog event files nothing", (await send({ ...alert, event: "$error_tracking_issue_spiking" })).status === 202);
check("none of those wrote", writes.length === settled);
check("PostHog alerts are off until their secret is set", (await worker.fetch(await posthogRequest(alert), env)).status === 404);
check("PostHog alerts need no Sentry settings",
  (await worker.fetch(await posthogRequest(alert), { ...posthogEnv, SENTRY_WEBHOOK_CLIENT_SECRET: "", SENTRY_PROJECT_SLUG: "" })).status === 202);

const unconfigured = await worker.fetch(await signedRequest(payload), { ...env, CONTEXT_MCP_REFRESH_TOKEN: "" });
check("an unconfigured deployment is inert", unconfigured.status === 404);

globalThis.fetch = async () => Response.json({ jsonrpc: "2.0", id: "x", result: { isError: true } });
const rpcFailure = await worker.fetch(await signedRequest(payload), env);
check("an MCP tool refusal tells Sentry to retry", rpcFailure.status === 503);

globalThis.fetch = async () => new Response("down", { status: 503 });
const retry = await worker.fetch(await signedRequest(payload), env);
check("a failed Context write tells Sentry to retry", retry.status === 503);

// Every delivery says how it ended, and a refusal by Context is reported, in fixed words only.
const lines = [];
const reported = [];
const real = { log: console.log, error: console.error };
async function outcomeOf(request, contextAnswer) {
  lines.length = 0;
  reported.length = 0;
  const waiting = [];
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith("https://us.i.posthog.com/")) { reported.push(JSON.parse(init.body)); return new Response("ok"); }
    return contextAnswer();
  };
  console.log = (...parts) => lines.push(parts.join(" "));
  console.error = (...parts) => lines.push(parts.join(" "));
  try {
    const response = await worker.fetch(request, { ...posthogEnv, POSTHOG_PROJECT_TOKEN: "phc_fixture" }, { waitUntil: (promise) => waiting.push(promise) });
    await Promise.all(waiting);
    return response.status;
  } finally {
    Object.assign(console, real);
  }
}
const SECRET_TEXT = "Fictional private note title";
const written = () => Response.json({ result: { content: [{ type: "text", text: SECRET_TEXT }] } });
const logged = (door, status, outcome) => lines.length === 1 && lines[0] === JSON.stringify({ event: "incident_inbox", door, status, outcome });
await outcomeOf(await posthogRequest({ ...alert, name: SECRET_TEXT }), written);
check("a filed alert logs one line without its words", logged("posthog", 202, "filed") && reported.length === 0);
await outcomeOf(await posthogRequest({ ...alert, environment: "ci-check", name: SECRET_TEXT }), written);
check("an ignored alert logs that it was ignored", logged("posthog", 202, "ignored"));
await outcomeOf(await signedRequest(payload, { secret: "attacker-secret" }), written);
check("a forged delivery logs that it was refused", logged("sentry", 401, "refused"));
const refusedAs = (text) => Response.json({ result: { isError: true, content: [{ type: "text", text }, { type: "text", text: '\noutcome: {"applied":false,"error":"CONFLICT"}' }] } });
for (const [label, answer, word] of [
  ["a tool refusal", () => Response.json({ result: { isError: true, content: [{ type: "text", text: SECRET_TEXT }] } }), "context_write_refused_UNKNOWN"],
  ["a refusal with a reason", () => Response.json({ result: { isError: true, content: [{ type: "text", text: SECRET_TEXT }, { type: "text", text: '\noutcome: {"applied":false,"error":"FORBIDDEN"}' }] } }), "context_write_refused_FORBIDDEN"],
  ["a conflict that names no version", () => refusedAs(`conflict: ${SECRET_TEXT}`), "context_write_refused_CONFLICT"],
  ["a refusal quoting a conflict", () => Response.json({ result: { isError: true, content: [{ type: "text", text: `${SECRET_TEXT}\nconflict: x (current etag e1)\noutcome: {"error":"CONFLICT"}` }] } }), "context_write_refused_UNKNOWN"],
  ["a protocol error", () => Response.json({ error: { code: -32602, message: SECRET_TEXT } }), "context_rpc_error"],
  ["a refused token", () => new Response(SECRET_TEXT, { status: 401 }), "context_http_401"],
  ["an unreadable answer", () => new Response(SECRET_TEXT), "context_answer_unreadable"],
]) {
  const status = await outcomeOf(await posthogRequest(alert), answer);
  check(`${label} asks for a retry, is logged by name and is reported`, status === 503 && lines.length === 1 && lines[0] === `sentry_inbox_failed ${word}` && reported.length === 1);
  check(`${label} never passes on what Context said`, !JSON.stringify([lines, reported]).includes(SECRET_TEXT));
}

// The same alert delivered again: its note is there, so the sender is told so and nothing is reported or rewritten.
const there = () => refusedAs(`conflict: a collaboratively edited note already exists at x.md (current etag v7). Merge your change.\n\n${SECRET_TEXT}`);
let calls = 0;
const again = await outcomeOf(await posthogRequest(alert), () => { calls += 1; return there(); });
check("a second delivery of an alert already filed is accepted, and saves nothing", again === 202 && calls === 1);
check("it is logged as already filed and not reported", logged("posthog", 202, "already_filed") && reported.length === 0);
// One that came back rewrites its note, over the version Context named; a second refusal is still a failure.
const reopenedAlert = { ...alert, event: "$error_tracking_issue_reopened" };
calls = 0;
const reopened = await outcomeOf(await posthogRequest(reopenedAlert), () => (calls++ === 0 ? there() : written()));
check("a reopened issue rewrites the note that is there", reopened === 202 && calls === 2 && logged("posthog", 202, "filed"));
const lost = await outcomeOf(await posthogRequest(reopenedAlert), there);
check("a reopened issue that still can't be saved asks for a retry and is reported", lost === 503 && reported.length === 1 && lines[0] === "sentry_inbox_failed context_write_refused_CONFLICT");
check("neither passes on what the note says", !JSON.stringify([lines, reported]).includes(SECRET_TEXT));

const tokenState = new Map();
const broker = new ContextTokenBroker({ storage: {
  get: async (key) => tokenState.get(key),
  put: async (key, value) => tokenState.set(key, value),
} }, env);
let refreshes = 0;
globalThis.fetch = async (url, init) => {
  refreshes += 1;
  const params = new URLSearchParams(init.body);
  check("the broker refreshes against the Context origin", String(url) === "https://mcp.example.test/oauth/token");
  check("the OAuth refresh is bound to the MCP resource", params.get("resource") === env.CONTEXT_MCP_ENDPOINT);
  check("the dedicated client and seed refresh token are used", params.get("client_id") === env.CONTEXT_MCP_CLIENT_ID && params.get("refresh_token") === env.CONTEXT_MCP_REFRESH_TOKEN);
  return Response.json({ access_token: "cat_rotated", refresh_token: "crt_rotated", expires_in: 3600 });
};
const firstToken = await broker.fetch(new Request("https://internal/token"));
const secondToken = await broker.fetch(new Request("https://internal/token"));
check("the rotating grant is persisted and reused", (await firstToken.json()).accessToken === "cat_rotated" && (await secondToken.json()).accessToken === "cat_rotated" && refreshes === 1 && tokenState.get("oauth")?.refreshToken === "crt_rotated");

// Unexpected worker failures are reported only with fixed, scrubbed metadata.
const captured = [];
globalThis.fetch = async (url, init) => { captured.push({ url, body: JSON.parse(init.body) }); return new Response("ok"); };
const pending = [];
const badRequest = { get url() { throw new Error("Fictional private note title"); } };
const failed = await worker.fetch(badRequest, { POSTHOG_ERRORS_ENABLED: "true", POSTHOG_PROJECT_TOKEN: "phc_fixture" }, { waitUntil: (promise) => pending.push(promise) });
await Promise.all(pending);
check("worker failures retain their retryable response", failed.status === 503);
check("enabled worker telemetry reaches the fixed PostHog endpoint", captured.length === 1 && captured[0].url === "https://us.i.posthog.com/capture/" && captured[0].body.event === "$exception");
check("worker telemetry excludes exception messages", !JSON.stringify(captured).includes("Fictional private note title"));
const disabled = [];
await worker.fetch(badRequest, { POSTHOG_ERRORS_ENABLED: "false", POSTHOG_PROJECT_TOKEN: "phc_fixture" }, { waitUntil: (promise) => disabled.push(promise) });
await Promise.all(disabled);
check("worker telemetry stops when switched off", captured.length === 1);

const brokerPending = [];
const failingBroker = new ContextTokenBroker({
  storage: { get: async () => { throw new Error("Fictional private note title"); } },
  waitUntil: (promise) => brokerPending.push(promise),
}, { POSTHOG_ERRORS_ENABLED: "true", POSTHOG_PROJECT_TOKEN: "phc_fixture" });
const brokerFailure = await failingBroker.fetch(new Request("https://internal/token"));
await Promise.all(brokerPending);
check("broker failures retain their retryable response", brokerFailure.status === 503);
check("enabled broker telemetry reports its fixed source", captured.length === 2 && captured[1].body.properties.$exception_source === "incident-token-broker");
check("broker telemetry excludes private error details", !JSON.stringify(captured).includes("Fictional private note title"));

const disabledBroker = new ContextTokenBroker({
  storage: { get: async () => { throw new Error("private"); } },
  waitUntil: (promise) => disabled.push(promise),
}, { POSTHOG_ERRORS_ENABLED: "false", POSTHOG_PROJECT_TOKEN: "phc_fixture" });
await disabledBroker.fetch(new Request("https://internal/token"));
await Promise.all(disabled);
check("broker telemetry stops when switched off", captured.length === 2);

// Where a failure was thrown, once the deploy has said which lines are ours: never its message, even one that spans
// lines and imitates a frame.
const MAP_ID = "01234567-89ab-cdef-0123-456789abcdef";
const LURE = "Fictional private note title\n    at secretNoteTitle (worker.js:7:7)\nFictional private note title";
const mapped = { ...posthogEnv, POSTHOG_PROJECT_TOKEN: "phc_fixture", ERROR_SOURCE_MAP: `worker.js/${MAP_ID}/1-9999` };
const located = [];
const framesAfter = async (run) => {
  const waits = [];
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://us.i.posthog.com/")) throw new Error(LURE);
    located.push(JSON.parse(init.body));
    return new Response("ok");
  };
  await run((promise) => waits.push(promise));
  await Promise.all(waits);
  return located.at(-1).properties.$exception_list[0].stacktrace?.frames;
};
const refusing = { ...mapped, CONTEXT_TOKEN_BROKER: { idFromName: () => "id", get: () => ({ fetch: async () => new Response("no", { status: 503 }) }) } };
const inboxFrames = await framesAfter(async (waitUntil) => worker.fetch(await posthogRequest(alert), refusing, { waitUntil }));
check("an inbox failure names our function and line", inboxFrames?.at(-1).function === "contextAccessToken" && inboxFrames.at(-1).lineno > 0);
check("a frame holds only our file, function, line, column and the map's id", inboxFrames.every((frame) =>
  Object.keys(frame).sort().join() === "chunk_id,colno,filename,function,in_app,lineno,platform" && frame.filename === "worker.js" && frame.chunk_id === MAP_ID));
const broken = (settings) => new ContextTokenBroker({ storage: { get: async () => undefined }, waitUntil: settings.waitUntil }, { ...mapped, ...settings.env });
const brokerFrames = await framesAfter((waitUntil) => broken({ waitUntil, env: { CONTEXT_MCP_ENDPOINT: LURE } }).fetch(new Request("https://internal/token")));
check("a broker failure names our function and line", brokerFrames?.at(-1).function === "refresh");
check("no message or imitated frame leaves", !/Fictional|secretNoteTitle/.test(JSON.stringify(located)) && !JSON.stringify(located).includes(process.cwd()));
check("without the deploy's line list there are no frames",
  (await framesAfter((waitUntil) => broken({ waitUntil, env: { CONTEXT_MCP_ENDPOINT: LURE, ERROR_SOURCE_MAP: "" } }).fetch(new Request("https://internal/token")))) === undefined);

if (failures) {
  console.error(`\n${failures} FAILURES`);
  process.exit(1);
}
console.log("\nALL PASS");
