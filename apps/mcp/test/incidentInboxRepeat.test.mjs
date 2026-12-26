/**
 * The incident inbox reads this gateway's own refusal (SUPA-256): a second delivery of an alert finds its note already
 * there. The refusal is the real one, so a change to its words fails here and not in production, where the inbox would
 * go back to reporting a filed alert as lost.
 */
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import inbox from "../../../infra/sentry-worker/src/worker.js";
import { withOutcome } from "../src/mcp/outcome.js";
import { alreadyThereRefusal } from "../src/tools/notes/alreadyThere.js";

const WORDS = "Fictional private note title";
const text = await alreadyThereRefusal(null, "inbox/posthog-x.md", { etag: "v7" }, WORDS, async () => null);
const refused = withOutcome("write_note", { isError: true, content: [{ type: "text", text }] }, {});

const env = {
  POSTHOG_WEBHOOK_SECRET: "fake-signing-secret-0123456789", CONTEXT_MCP_REFRESH_TOKEN: "fake", CONTEXT_MCP_CLIENT_ID: "fake",
  CONTEXT_MCP_ENDPOINT: "https://context.example.test/mcp", SENTRY_INCIDENT_PREFIX: "inbox",
  CONTEXT_TOKEN_BROKER: { idFromName: () => "id", get: () => ({ fetch: async () => Response.json({ accessToken: "fake" }) }) },
};
const real = { fetch: globalThis.fetch, log: console.log, error: console.error };
async function deliver(event) {
  const saves = [];
  globalThis.fetch = async (_url, init) => {
    const { arguments: args } = JSON.parse(init.body).params;
    saves.push(args);
    return Response.json({ result: args.expected_etag === "v7" ? { content: [] } : refused });
  };
  console.log = console.error = () => {};
  const body = JSON.stringify({ event, issue_id: "0189abcd-0123-4567-89ab-0123456789ab", environment: "production", severity: "error" });
  const signature = `sha256=${createHmac("sha256", env.POSTHOG_WEBHOOK_SECRET).update(body).digest("hex")}`;
  try {
    const request = new Request("https://inbox.example.test/posthog", { method: "POST", body, headers: { "X-Hub-Signature-256": signature } });
    return { status: (await inbox.fetch(request, env)).status, saves };
  } finally {
    globalThis.fetch = real.fetch;
    Object.assign(console, { log: real.log, error: real.error });
  }
}

const repeat = await deliver("$error_tracking_issue_created");
assert.equal(repeat.status, 202);
assert.equal(repeat.saves.length, 1, "the note already there is left alone");
const reopened = await deliver("$error_tracking_issue_reopened");
assert.equal(reopened.status, 202);
assert.deepEqual(reopened.saves.map((save) => save.expected_etag), [undefined, "v7"]);
console.log("PASS  the incident inbox knows this gateway's refusal of a note already there");
