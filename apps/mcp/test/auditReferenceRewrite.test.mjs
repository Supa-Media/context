/**
 * A MOVE TELLS THE CONTROL PLANE THAT THE WEBSITE'S ROUTES MAY HAVE CHANGED.
 *
 * A published page can show or link a note that is not published, so moving that note can change what the site
 * serves though no path under `website/` was named. The links themselves are followed afterwards, from the
 * workspace object's move log (`links.test.mjs`, `moveLog.test.mjs`).
 */

import { notesOnObjects } from "./objectHomes.mjs";
import worker from "../src/index.js";
import {
  CONTROL_PLANE_ORIGIN,
  GATEWAY_SECRET,
  createControlPlaneStub,
  createS3Backend,
} from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { texStoreNamespace } from "./texStoreFixture.mjs";

const S3_ENDPOINT = "https://s3.example-refwrite.test";
const TOKEN_OWNER = `cat_refwrite_own_${"0".repeat(23)}`;

const PRIVACY_MANIFEST =
  "---\nrole: privacy-manifest\n---\n\n" +
  "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
  "folder_defaults:\n  1-projects: team\n  website: team\n\n" +
  "note_overrides:\n  # none\n```\n\n" +
  "<!-- END BRAIN PRIVACY RULES -->\n";

function binding(bucket) {
  return {
    provider: "s3",
    endpoint: S3_ENDPOINT,
    region: "auto",
    bucket,
    accessKeyId: "AKIAEXAMPLEEXAMPLEAP",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEAP",
    forcePathStyle: true,
    capabilities: {
      conditionalWrite: true,
      conditionalCreate: true,
      conditionalDelete: true,
      serverSideCopy: false,
    },
    status: "active",
  };
}

async function callTool(env, name, args = {}, token = TOKEN_OWNER) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name, arguments: args },
      }),
    }),
    env,
    ctx,
  );
  const text = await response.text();
  await settle();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = null;
  }
  return body?.result?.content?.[0]?.text || "";
}

export async function runReferenceRewriteAuditChecks(check) {
  const s3 = createS3Backend(S3_ENDPOINT);
  const restoreS3 = s3.install();
  const controlPlane = createControlPlaneStub();
  const restoreControlPlane = controlPlane.install();

  controlPlane.addWorkspace("ws_refwrite", "refwrite", binding("ref-rewrite"));
  await controlPlane.addGrant({
    accessToken: TOKEN_OWNER,
    workspaceId: "ws_refwrite",
    role: "owner",
    scopes: ["context:read", "context:write", "context:private"],
    clientId: "mcp_client_refwrite",
    userId: "user_refwrite",
  });

  const bucket = s3.bucketFor("ref-rewrite");
  const env = { CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace, GATEWAY_SECRET };
  controlPlane.serveTreesFrom(env, { s3 });
  notesOnObjects(controlPlane, env);

  // Count the announcements the way the resolver's freshness depends on them:
  // one POST per report, over the stub's own fetch.
  const reports = { count: 0 };
  const beneath = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input.url;
    const parsed = new URL(url);
    if (url.startsWith(CONTROL_PLANE_ORIGIN) && parsed.pathname === "/gateway/website") {
      reports.count += 1;
    }
    return beneath(input, init);
  };

  try {
    const seed = (path, body) => bucket.set(path, { body, etag: `seed-${path}` });
    seed("privacy.md", PRIVACY_MANIFEST);
    seed("1-projects/foo.md", "# Foo\n\nthe note everything points at\n");
    seed("website/about.md", "# About\n\nSee [foo](../1-projects/foo.md) for the details.\n");
    const beforeReports = reports.count;

    const moveResult = await callTool(env, "move_note", {
      source: "1-projects/foo.md",
      destination: "1-projects/bar.md",
    });

    check(
      "moving a note a published page links to tells the control plane its route index may be out of date",
      moveResult.includes("1-projects/bar.md") && reports.count > beforeReports,
    );
  } finally {
    globalThis.fetch = beneath;
    restoreControlPlane();
    restoreS3();
  }
}
