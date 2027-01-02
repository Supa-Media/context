/**
 * `write_note` `site` — an agent checks a website's draft and publishes it.
 *
 * The control plane decides everything (who may, what the draft is, what is
 * released); its own suite proves that (`apps/convex/__tests__/controlPlane/
 * siteGateway.test.ts`). What is proved here is the gateway's half:
 *
 *  1. The call carries this connection's own token and context, and the
 *     draft the agent was given, and nothing the agent did not pass.
 *  2. A refusal is one sentence whatever its cause, and an argument that is
 *     wrong is refused before anything is sent.
 *  3. The answer is worded so an agent can act on it: the draft to publish,
 *     what changed, what stops Publish, the conflict, the live addresses.
 *  4. Nothing is written to the bucket.
 */

import worker from "../src/index.js";
import { CONTROL_PLANE_ORIGIN, GATEWAY_SECRET, createControlPlaneStub } from "./controlPlaneStub.mjs";
import { createWorkerCtx } from "./workerCtx.mjs";
import { approving } from "./egressApproval.mjs";
import { CONTROL_PLANE_SITE_TIMEOUT_MS, CONTROL_PLANE_TIMEOUT_MS } from "../src/controlPlane/client.js";
import { ControlPlaneError, createControlPlane } from "../src/controlPlane.js";
import { toolSiteAction } from "../src/tools/notes/site.js";
import { texStoreNamespace } from "./texStoreFixture.mjs";
import { withNotesOnObjects } from "./objectHomes.mjs";

const EDITOR_TOKEN = `cat_site_editor_${"0".repeat(16)}`;
const MEMBER_TOKEN = `cat_site_member_${"0".repeat(16)}`;
const DRAFT = "3fa9c2e01b7d4a65";
const NEWER = "9b1c0d2e3f4a5b6c";

const STATUS = {
  action: "status",
  enabled: true,
  handle: "studio",
  draft: DRAFT,
  publishedRevision: 4,
  publishedAt: Date.UTC(2026, 9, 3, 7, 30),
  addresses: ["https://context.lc/@studio", "https://studio.example.com"],
  pages: [
    { path: "website/index.md", address: "/", status: "live", audience: "public", role: null, changed: false, problems: [] },
    { path: "website/about.md", address: "/about", status: "live", audience: "public", role: null, changed: true, problems: [] },
    { path: "website/layout.html.md", address: null, status: "live", audience: "public", role: "frame", changed: true, problems: [] },
  ],
  removed: [{ path: "website/old.md", address: "/old" }],
};

function createBucket() {
  const objects = new Map();
  return {
    objects,
    seed(key, body) {
      objects.set(key, { body, etag: `e${objects.size + 1}`, uploaded: new Date() });
    },
    async get(key) {
      const stored = objects.get(key);
      return stored ? { etag: stored.etag, text: async () => stored.body } : null;
    },
    async put(key, value) {
      objects.set(key, { body: String(value), etag: `w${objects.size + 1}`, uploaded: new Date() });
      return { etag: `w${objects.size}` };
    },
    async delete(key) {
      objects.delete(key);
      return {};
    },
    async list({ prefix } = {}) {
      return {
        objects: [...objects.keys()]
          .filter((key) => !prefix || key.startsWith(prefix))
          .sort()
          .map((key) => ({ key, size: objects.get(key).body.length, uploaded: objects.get(key).uploaded, etag: objects.get(key).etag })),
        truncated: false,
      };
    },
  };
}

/** The editor's own app, which approves what the gate holds (`egressApproval.mjs`). */
const CONSOLE_EDITOR = `cat_site_console_editor_${"0".repeat(16)}`;

async function call(env, token, args) {
  const result = await approving(() => callOnce(env, token, args), {
    env,
    consoleToken: token === EDITOR_TOKEN ? CONSOLE_EDITOR : null,
  });
  return { text: result?.content?.[0]?.text ?? JSON.stringify(result), isError: result?.isError === true };
}

async function callOnce(env, token, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_note", arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  return body?.result ?? { isError: true, content: [{ type: "text", text: JSON.stringify(body) }] };
}

async function rawCall(env, token, args) {
  const { ctx, settle } = createWorkerCtx();
  const response = await worker.fetch(
    new Request("https://mcp.context.test/mcp", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "write_note", arguments: args } }),
    }),
    env,
    ctx,
  );
  const body = await response.json();
  await settle();
  return body?.result?.content ?? [];
}

export async function runSiteActionChecks(check) {
  const bucket = createBucket();
  bucket.seed(
    "privacy.md",
    "---\nrole: privacy-manifest\nversion: 1\n---\n\n" +
      "<!-- BEGIN BRAIN PRIVACY RULES -->\n\n```yaml\ndefault_visibility: private\n\n" +
      "folder_defaults:\n  index.md: team\n  website: team\n```\n\n" +
      "<!-- END BRAIN PRIVACY RULES -->\n",
  );
  bucket.seed("website/index.md", "# Home\n");
  let answer = STATUS;
  // One answer for every action, or a function of the request for a call that asks twice (publish with no draft).
  const controlPlane = createControlPlaneStub({ site: async (_cleared, body) => (typeof answer === "function" ? answer(body) : answer) });
  const restore = controlPlane.install();
  try {
    controlPlane.addWorkspace("ws_site", "studio", {
      provider: "r2-binding",
      bindingName: "SITE_BUCKET",
      capabilities: { conditionalWrite: true, conditionalCreate: true },
      status: "active",
    });
    await controlPlane.addGrant({
      accessToken: EDITOR_TOKEN,
      workspaceId: "ws_site",
      role: "editor",
      scopes: ["context:read", "context:write"],
      clientId: "mcp_client_site_editor",
      userId: "user_editor",
    });
    await controlPlane.addGrant({
      accessToken: CONSOLE_EDITOR,
      workspaceId: "ws_site",
      role: "editor",
      scopes: ["context:read", "context:write"],
      clientId: "context_console",
      userId: "user_editor",
    });
    await controlPlane.addGrant({
      accessToken: MEMBER_TOKEN,
      workspaceId: "ws_site",
      role: "member",
      scopes: ["context:read", "context:write"],
      clientId: "mcp_client_site_member",
      userId: "user_member",
    });
    const shots = [];
    let shotAnswer = null;
    const env = {
      CONTROL_PLANE_URL: CONTROL_PLANE_ORIGIN, TEX_STORE: texStoreNamespace().namespace,
      GATEWAY_SECRET,
      NATIVE_BINDINGS: "SITE_BUCKET",
      SITE_BUCKET: bucket,
      SITE_SHOTS: {
        async fetch(url, init) {
          shots.push({ url, body: JSON.parse(init.body) });
          return new Response(JSON.stringify(shotAnswer), { status: shotAnswer ? 200 : 503 });
        },
      },
    };
    controlPlane.serveTreesFrom(env);
    withNotesOnObjects(controlPlane, env);
    const before = JSON.stringify([...bucket.objects.entries()]);
    const sent = () => controlPlane.siteCalls.at(-1);

    // -- status
    const status = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("an editor's status names the draft, the published revision and the addresses", !status.isError &&
      status.text.includes(`draft ${DRAFT}`) &&
      status.text.includes("published revision 4 (2026-10-03 07:30 UTC)") &&
      status.text.includes("https://studio.example.com"));
    check("...what changed and what publishing takes down",
      status.text.includes("website/about.md → /about") &&
      status.text.includes("website/layout.html.md") &&
      status.text.includes("publishing takes down (1): website/old.md → /old"));
    check("...and nothing about visits when nobody can say", !status.text.includes("visits"));
    const plain = answer;
    answer = { ...STATUS, visits: { week: 5, month: 15, pages: [{ address: "/", week: 5, month: 12 }, { address: "/about", week: 0, month: 3 }] } };
    const visited = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("...and how often its pages were opened, when that is known",
      visited.text.includes("5 in the last 7 days, 15 in the last 30; most opened in 30 days: / 12, /about 3."));
    answer = plain;
    // The six tools (2026-10-16) refuse write_note's `site`; manage website is
    // the call every client can make.
    // Dev, 2026-12-11: one call publishes, with no draft to copy.
    check("...and the one call that publishes it, as the six tools make it",
      status.text.includes(`manage { action: "website", args: { action: "publish" } }`) && !status.text.includes(`draft: "${DRAFT}"`));
    check("...and how the site is built: the frame, and each page's address and note",
      status.text.includes("how this site is built:") &&
      status.text.includes("frame around every page (header, menu, footer, { content }): website/layout.html.md") &&
      status.text.includes("stylesheets: none, the default look") &&
      status.text.includes("/about ← website/about.md"));
    check("the call carried this connection's token, its own context and the action, and no draft it was not given",
      sent()?.accessToken === EDITOR_TOKEN && sent()?.expectedWorkspaceId === "ws_site" &&
      sent()?.action === "status" && !("draft" in sent()));

    // Dev, 2026-12-11: Tex sent { op: "publish" }; op is read as action, so the call lands.
    const viaOp = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { op: "status" } });
    check("site { op } is read as { action }", !viaOp.isError && viaOp.text.includes(`draft ${DRAFT}`) &&
      sent()?.action === "status" && !("op" in sent()));

    answer = {
      ...STATUS,
      pages: [{ path: "website/broken.md", address: "/broken", status: "problem", audience: "public", role: null, changed: false, problems: ["audience must be public or members."] }],
      removed: [],
    };
    const broken = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("a page that stops Publish is listed with its reason, and no publish call is offered",
      broken.text.includes("- website/broken.md: audience must be public or members.") && !broken.text.includes('action: "publish"'));

    answer = { ...STATUS, enabled: false, draft: null, pages: [], removed: [], addresses: [] };
    const off = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("a site that is off says only the owner can turn it on", off.text.includes("the website is off"));

    // -- check
    answer = {
      action: "check",
      enabled: true,
      draft: DRAFT,
      routes: [
        { address: "/", path: "website/index.md", status: "live", audience: "public" },
        { address: "/contact", path: "website/contact.md", status: "draft", audience: "public" },
      ],
      pageProblems: [],
      links: [{ path: "website/layout.html.md", line: 4, target: "/abuot", problem: "no page has the address /abuot; did you mean /about?" }],
      pictures: [
        { name: "logo.png", bytes: 2048, usedBy: ["website/layout.html.md"], labels: [], problem: null },
        { name: "team.jpg", bytes: 4096, usedBy: ["website/about.md"], labels: ["original photograph"], problem: null },
        { name: "gone.png", bytes: null, usedBy: ["website/about.md"], problem: "no picture is stored under this exact name" },
      ],
      code: [{ path: "website/layout.html.md", role: "frame", removed: [{ line: 6, what: "<template> and everything inside it", why: "a <template> is never drawn, so nothing inside it shows" }] }],
      warnings: [{ path: "website/layout.html.md", why: "{ content } sits inside something the cleaner removes, so every page drawn with it shows nothing" }],
      more: { links: 0, removed: 0 },
      inspected: { path: "website/layout.html.md", output: "<header></header>", truncated: false },
    };
    const checked = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "check", inspect: "website/layout.html.md" } });
    check("a check names the draft and every address with its file", !checked.isError &&
      checked.text.includes(`website check · draft ${DRAFT}`) &&
      checked.text.includes("/ ← website/index.md; /contact ← website/contact.md (draft)"));
    check("...links that go nowhere by note and line, pictures by size and use",
      checked.text.includes("- website/layout.html.md:4 → /abuot: no page has the address /abuot; did you mean /about?") &&
      checked.text.includes("- logo.png (2 KB), used by website/layout.html.md\n") &&
      checked.text.includes('- team.jpg (4 KB), "original photograph", used by website/about.md') &&
      checked.text.includes("- gone.png, used by website/about.md: no picture is stored under this exact name"));
    check("...what the cleaner removed, by line, and what draws nothing",
      checked.text.includes("- website/layout.html.md:6 <template> and everything inside it: a <template> is never drawn") &&
      checked.text.includes("draws nothing, or less than it says (1):"));
    check("...and the inspected note as the site draws it, fenced",
      checked.text.includes("website/layout.html.md as the site draws it:\n```html\n<header></header>\n```"));
    check("the check carried the note to inspect as path", sent()?.action === "check" && sent()?.path === "website/layout.html.md");
    const badInspect = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "check", inspect: "privacy.md" } });
    const inspectOnStatus = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status", inspect: "website/a.md" } });
    check("inspect names a note under website/, and only goes with check",
      badInspect.isError && inspectOnStatus.isError && sent()?.path === "website/layout.html.md");

    // -- screenshot
    const measured = (overrides = {}) => ({
      overflowX: 0, wide: [], bottomReachable: true, scrollHeight: 2400, viewportHeight: 844,
      clipped: [], brokenImages: [], headings: ["h1 Welcome"], textLength: 300, ...overrides,
    });
    answer = { action: "screenshot", url: "https://context.lc/@studio/about", address: "/about", revision: 5 };
    shotAnswer = {
      shots: [
        { size: "phone", width: 390, height: 2400, truncated: false, jpeg: "AAAA", measurements: measured({ overflowX: 42, wide: [{ element: "header.masthead", by: 42 }] }), errors: [] },
        { size: "desktop", width: 1280, height: 5000, truncated: true, below: 1200, jpeg: "BBBB", measurements: measured({ bottomReachable: false, clipped: [{ element: "div.hero", hidden: 300 }], brokenImages: ["Logo"] }), errors: ["TypeError: x"] },
      ],
      failures: [{ size: "tablet", reason: "Navigation timeout" }],
    };
    const photo = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", sizes: ["phone", "tablet", "desktop"] } });
    const raw = await rawCall(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", section: " Photos " } });
    check("a screenshot asks the control plane for that page, then photographs only the address it built",
      sent()?.action === "screenshot" && sent()?.path === "/about" &&
      shots.length === 2 && shots[0].url === "https://site-shots/shoot" &&
      shots[0].body.url === "https://context.lc/@studio/about" &&
      JSON.stringify(shots[0].body.sizes) === JSON.stringify(["phone", "tablet", "desktop"]));
    check("a picture cut short says what was changed may be below it, and a section is where the next one starts",
      photo.text.includes("(1200px are below it)") && photo.text.includes("with section set to that part's heading") &&
      shots[0].body.section === undefined && shots[1].body.section === "Photos" && JSON.stringify(raw).includes('from \\"Photos\\" down'));
    check("...and reports each width's sideways scroll, bottom, hidden boxes, broken pictures and errors",
      !photo.isError &&
      photo.text.includes("published revision 5") &&
      photo.text.includes("sideways scroll: content is 42px wider than the screen (widest: header.masthead +42px)") &&
      photo.text.includes("the bottom of the page cannot be scrolled to") &&
      photo.text.includes("div.hero hides 300px") &&
      photo.text.includes("pictures that did not load: Logo") &&
      photo.text.includes("errors in the page: TypeError: x") &&
      photo.text.includes("tablet: failed: Navigation timeout"));
    check("...with each picture as an image the agent can look at",
      raw.filter((part) => part.type === "image").map((part) => part.data).join() === "AAAA,BBBB" &&
      raw.every((part) => part.type !== "image" || part.mimeType === "image/jpeg"));

    answer = { action: "screenshot", url: null, address: null, revision: null, message: "/members is for members only, and the browser that takes screenshots is not signed in, so it would only see the sign-in page." };
    const refusedShot = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/members" } });
    check("a page the control plane will not hand over is refused with its reason, and no browser is opened",
      refusedShot.isError && refusedShot.text.includes("members only") && shots.length === 2);
    answer = { action: "screenshot", url: "https://context.lc/@studio", address: "/", revision: 5 };
    shotAnswer = null;
    const busy = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot" } });
    check("a browser that cannot answer is an error, never an empty success", busy.isError && busy.text.startsWith("no screenshot"));
    const badSection = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "check", section: "Photos" } });
    const badSize = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", sizes: ["watch"] } });
    const badPage = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "https://evil.test/" } });
    const pageOnCheck = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "check", page: "/" } });
    check("an unknown size, a page that is not an address, and a page on another action are refused before anything is sent",
      badSection.isError && badSize.isError && badPage.isError && pageOnCheck.isError && shots.length === 3);
    // -- the saved page, before it is published
    answer = { action: "screenshot", url: "https://context.lc/@studio/about", address: "/about", revision: 5, html: "<main>Saved</main>", draft: "3fa9c2e01b7d4a65", changed: ["", "Photos"], shownAsText: ["<marquee>"] };
    shotAnswer = { shots: [{ size: "phone", section: "Photos", width: 390, height: 2000, truncated: false, jpeg: "CCCC", measurements: measured(), errors: [] }], failures: [], drawn: true };
    const saved = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", unpublished: true } });
    check("a picture of the saved page is asked for by name and drawn from the page itself, at phone width, part by part",
      sent()?.unpublished === true && shots.at(-1).body.html === "<main>Saved</main>" &&
      JSON.stringify([shots.at(-1).body.sizes, shots.at(-1).body.sections]) === '[["phone"],["","Photos"]]');
    check("...and says it is not published, what differs, and the code visitors would read, without the page's own HTML",
      !saved.isError && saved.text.includes("before it is published (draft 3fa9c2e01b7d4a65)") && saved.text.includes("Visitors still see revision 5") &&
      saved.text.includes('the top of the page, "Photos"') && saved.text.includes("read this code as words on the page: <marquee>") && !saved.text.includes("<main>"));
    shotAnswer = { ...shotAnswer, drawn: undefined };
    const oldBrowser = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", unpublished: true } });
    shotAnswer = { ...shotAnswer, drawn: true, shots: [{ ...shotAnswer.shots[0], missed: true }] };
    const missing = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", unpublished: true } });
    check("a browser that did not draw the saved page is an error, and a heading the page does not show is said",
      oldBrowser.isError && oldBrowser.text.includes("not available yet") && missing.text.includes('does not show the heading "Photos"') && !missing.text.includes('from "Photos" down'));
    const photographed = shots.length;
    answer = { action: "screenshot", url: "https://context.lc/@studio/about", address: "/about", revision: 5 };
    const older = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot", page: "/about", unpublished: true } });
    const wrongAction = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "check", unpublished: true } });
    check("the live page is never passed off as the saved one, and unpublished goes with a screenshot only",
      older.isError && older.text.includes("not available yet") && wrongAction.isError && shots.length === photographed);
    const unbound = await call({ ...env, SITE_SHOTS: undefined }, EDITOR_TOKEN, { path: "website/index.md", site: { action: "screenshot" } });
    check("a deployment with no browser says so", unbound.isError && unbound.text.includes("not available on this deployment"));

    // -- history
    answer = {
      action: "history",
      versions: [
        { revision: 7, publishedAt: Date.UTC(2026, 9, 3, 9, 0), pages: 3, live: true },
        { revision: 5, publishedAt: Date.UTC(2026, 9, 3, 7, 30), pages: 2, live: false },
      ],
      version: null,
    };
    const listed = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history" } });
    check("history lists the kept versions newest first, and which is live",
      !listed.isError && sent()?.action === "history" && !("revision" in sent()) &&
      listed.text.includes("- revision 7 (2026-10-03 09:00 UTC): 3 pages (live now)") &&
      listed.text.includes("- revision 5 (2026-10-03 07:30 UTC): 2 pages\n"));
    answer = {
      action: "history",
      versions: answer.versions,
      version: {
        revision: 5,
        publishedAt: Date.UTC(2026, 9, 3, 7, 30),
        files: [
          { path: "website/index.md", text: "# Home\n\nOld words\n" },
          { path: "website/site.css.md", text: "```css\nbody { color: red; }\n```\n" },
        ],
        more: ["website/long.md"],
        withheld: 1,
        addedSince: ["website/new.md"],
      },
    };
    const version = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history", revision: 5 } });
    check("a version's files come back fenced so a code note's own fence survives, with how to roll back",
      !version.isError && sent()?.revision === 5 &&
      version.text.includes("website/index.md:\n````markdown\n# Home\n\nOld words\n````") &&
      version.text.includes("website/site.css.md:\n````markdown\n```css\nbody { color: red; }\n```\n````") &&
      version.text.includes("makes it the draft") && version.text.includes("then publish it"));
    check("...naming the pages added since, the ones too long, and counting what is withheld without naming it",
      version.text.includes("added since this version (draft or delete them to match it): website/new.md") &&
      version.text.includes("ask for each with inspect: website/long.md") &&
      version.text.includes("1 page is not shown"));
    await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history", revision: 5, inspect: "website/long.md" } });
    check("one page of a version is asked for as path", sent()?.revision === 5 && sent()?.path === "website/long.md");
    answer = { action: "history", versions: [], version: null, message: "revision 99 is not one of the kept versions." };
    const unknown = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history", revision: 99 } });
    check("an unknown revision is an error with the control plane's words", unknown.isError && unknown.text.includes("not one of the kept versions"));
    const historyCalls = controlPlane.siteCalls.length;
    const badRevision = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history", revision: "latest" } });
    const revisionOnStatus = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status", revision: 5 } });
    const inspectWithoutRevision = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "history", inspect: "website/a.md" } });
    check("a revision that is not a number, a revision on another action, and inspect with no revision are refused before anything is sent",
      badRevision.isError && revisionOnStatus.isError && inspectWithoutRevision.isError && controlPlane.siteCalls.length === historyCalls);

    // -- publish
    answer = { action: "publish", published: true, draft: DRAFT, revision: 5, addresses: STATUS.addresses, problems: [] };
    const published = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish", draft: DRAFT } });
    check("publish passes the checked draft through and answers with the revision and live addresses",
      !published.isError && sent()?.draft === DRAFT && sent()?.action === "publish" &&
      published.text.includes(`published draft ${DRAFT} as revision 5`) &&
      published.text.includes("live at: https://context.lc/@studio, https://studio.example.com"));

    answer = { action: "publish", published: false, conflict: true, draft: NEWER, revision: 4, addresses: [], problems: [] };
    const conflict = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish", draft: DRAFT } });
    check("a draft that is no longer the folder is a conflict that names the new draft and says to check again",
      conflict.isError && conflict.text.includes(`now draft ${NEWER}`) && conflict.text.includes("Check it again"));

    answer = { action: "publish", published: false, draft: DRAFT, revision: 4, addresses: [], problems: [{ path: "website/broken.md", message: "audience must be public or members." }] };
    const refusedPages = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish", draft: DRAFT } });
    check("a publish stopped by a page names it", refusedPages.isError && refusedPages.text.includes("- website/broken.md: audience must be public or members."));

    answer = { action: "publish", published: false, draft: null, revision: null, addresses: [], problems: [], message: "Turn the website on to publish it. Only the workspace's owner can, in the app." };
    const disabled = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish", draft: DRAFT } });
    check("a site that is off is refused with the control plane's reason", disabled.isError && disabled.text.includes("Turn the website on"));

    // -- publish in one call (Dev, 2026-12-11): no draft passed, the gateway reads the status and publishes that draft
    const asked = [];
    answer = (body) => {
      asked.push(body.action === "publish" ? `publish ${body.draft}` : body.action);
      return body.action === "status"
        ? STATUS
        : { action: "publish", published: true, draft: body.draft, revision: 5, addresses: STATUS.addresses, problems: [] };
    };
    const oneCall = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("publish with no draft reads the status, then publishes exactly that draft",
      !oneCall.isError && JSON.stringify(asked) === JSON.stringify(["status", `publish ${DRAFT}`]));
    check("...and says what went live, what came down, and where",
      oneCall.text.includes("published revision 5.") &&
      oneCall.text.includes("now live (2): /about, website/layout.html.md") &&
      oneCall.text.includes("taken down (1): /old") &&
      oneCall.text.includes("live at: https://context.lc/@studio, https://studio.example.com"));

    answer = (body) =>
      body.action === "status"
        ? { ...STATUS, pages: STATUS.pages.map((entry) => (entry.address === "/about" ? { ...entry, shownAsText: ['<iframe src="https://x.test/y">'] } : entry)) }
        : { action: "publish", published: true, draft: body.draft, revision: 5, addresses: STATUS.addresses, problems: [] };
    const printed = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a publish says when a page prints code as words, so nobody calls it working",
      !printed.isError && printed.text.includes("NOT WORKING YET") && printed.text.includes('/about: <iframe src="https://x.test/y">') && !oneCall.text.includes("NOT WORKING YET"));

    asked.length = 0;
    let conflicts = 1;
    answer = (body) => {
      asked.push(body.action);
      if (body.action === "status") return STATUS;
      if (conflicts-- > 0) return { action: "publish", published: false, conflict: true, draft: NEWER, revision: 4, addresses: [], problems: [] };
      return { action: "publish", published: true, draft: body.draft, revision: 6, addresses: STATUS.addresses, problems: [] };
    };
    const raced = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a save landing mid-publish reads the status again once, and then publishes",
      !raced.isError && raced.text.includes("published revision 6.") && JSON.stringify(asked) === JSON.stringify(["status", "publish", "status", "publish"]));

    asked.length = 0;
    answer = (body) => {
      asked.push(body.action);
      return { ...STATUS, pages: [{ path: "website/broken.md", address: "/broken", status: "problem", audience: "public", role: null, changed: true, problems: ["audience must be public or members."] }], removed: [] };
    };
    const stopped = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a page that stops Publish stops the one call before any publish is sent",
      stopped.isError && stopped.text.includes("- website/broken.md: audience must be public or members.") && JSON.stringify(asked) === JSON.stringify(["status"]));

    answer = () => ({ ...STATUS, pages: STATUS.pages.map((page) => ({ ...page, changed: false })), removed: [] });
    const same = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("nothing saved since the last publish says so and publishes nothing",
      !same.isError && same.text.includes("nothing to publish") && controlPlane.siteCalls.at(-1)?.action === "status");

    answer = () => ({ ...STATUS, enabled: false, draft: null, pages: [], removed: [], addresses: [], settingsUrl: "https://context.lc/console/@studio?settings=website" });
    const offOne = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a site that is off is refused with where its owner turns it on",
      offOne.isError && offOne.text.includes("the website is off") && offOne.text.includes("?settings=website"));

    // -- status links: the page to write in the app, and the settings to turn a site on
    answer = {
      ...STATUS,
      settingsUrl: "https://context.lc/console/@studio?settings=website",
      pages: STATUS.pages.map((page) => ({ ...page, editUrl: `https://context.lc/note/@studio/${page.path}` })),
    };
    const linked = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("status names each page's link in the app, for a person to write it, and not a layout's",
      linked.text.includes("website/about.md https://context.lc/note/@studio/website/about.md") &&
      !linked.text.includes("note/@studio/website/layout.html.md") &&
      linked.text.includes("website settings (domain, turning it off): https://context.lc/console/@studio?settings=website"));
    answer = { ...STATUS, enabled: false, draft: null, pages: [], removed: [], settingsUrl: "https://context.lc/console/@studio?settings=website" };
    const offLinked = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status" } });
    check("a site that is off says so with the link where its owner turns it on",
      offLinked.text.includes("the website is off") && offLinked.text.includes("turn it on: https://context.lc/console/@studio?settings=website"));

    // -- domain
    const DOMAIN = {
      action: "domain",
      available: true,
      paying: true,
      owner: true,
      settingsUrl: "https://context.lc/console/@studio?settings=website",
      domain: {
        id: "dom_1",
        hostname: "studio-test.com",
        apex: true,
        status: "pending",
        stage: "ownership",
        ownershipVerified: false,
        routingVerified: false,
        httpsReady: false,
        problem: null,
        homeSlug: null,
        checkedAt: null,
        checkingSince: 0,
        records: [
          { purpose: "routing", type: "ALIAS", name: "studio-test.com", host: "@", value: "customers.context.lc", done: false },
          { purpose: "ownership", type: "TXT", name: "_context.studio-test.com", host: "_context", value: "context-verification=abc", done: true },
        ],
        oneClick: { provider: "GoDaddy", url: "https://dcc.godaddy.example/apply" },
        www: { hostname: "www.studio-test.com", live: false, stage: "ownership", problem: null },
      },
    };
    answer = DOMAIN;
    const connected = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "domain", hostname: " Studio-Test.com " } });
    check("a domain call carries the hostname, trimmed, and nothing else the agent did not pass",
      sent()?.action === "domain" && sent()?.hostname === "Studio-Test.com" && !("draft" in sent()) && !("path" in sent()));
    check("...and lists each record to add with what is found and what is missing",
      !connected.isError &&
      connected.text.includes("domain: studio-test.com · waiting for the records to show up in DNS") &&
      connected.text.includes("1 still missing") &&
      connected.text.includes("- missing: type ALIAS, host @, value customers.context.lc") &&
      connected.text.includes("- found: type TXT, host _context, value context-verification=abc"));
    check("...says what an ALIAS is called elsewhere, and offers the one-click setup",
      connected.text.includes("ANAME or CNAME flattening") &&
      connected.text.includes("one-click setup at GoDaddy: https://dcc.godaddy.example/apply"));
    const looked = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "domain" } });
    check("a domain call without a hostname sends none", !looked.isError && !("hostname" in sent()));
    answer = { ...DOMAIN, owner: false, domain: null, message: "Only the workspace's owner can connect a domain." };
    const refusedDomain = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "domain", hostname: "studio-test.com" } });
    check("a connect the control plane refused says why, as an error",
      refusedDomain.isError && refusedDomain.text.includes("not done: Only the workspace's owner can connect a domain."));
    answer = { ...DOMAIN, domain: { ...DOMAIN.domain, status: "active", stage: "live", records: DOMAIN.domain.records.map((r) => ({ ...r, done: true })), oneClick: null } };
    const live = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "domain" } });
    check("a live domain says so, with its address", live.text.includes("domain: studio-test.com · live") &&
      live.text.includes("every DNS record is in place.") && live.text.includes("served at https://studio-test.com"));
    const domainCalls = controlPlane.siteCalls.length;
    const misplaced = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "status", hostname: "studio-test.com" } });
    check("a hostname on any other action is refused before anything is sent",
      misplaced.isError && controlPlane.siteCalls.length === domainCalls);

    // -- refusals
    const callsBefore = controlPlane.siteCalls.length;
    const member = await call(env, MEMBER_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a member's connection is refused before anything is sent", member.isError && controlPlane.siteCalls.length === callsBefore);
    answer = null;
    const uncleared = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish" } });
    check("a refusal from the control plane is the one sentence, which names no cause",
      uncleared.isError && uncleared.text === "only this workspace's owners and editors can see a website's status or publish it, from a connection that can write. Ask an owner or editor to do it.");
    const badDraft = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "publish", draft: "latest" } });
    const badAction = await call(env, EDITOR_TOKEN, { path: "website/index.md", site: { action: "unpublish" } });
    const withContent = await call(env, EDITOR_TOKEN, { path: "website/index.md", content: "# Hi\n", site: { action: "status" } });
    check("a malformed draft, an unknown action and a site passed with content are refused before anything is sent",
      badDraft.isError && badAction.isError && withContent.isError && controlPlane.siteCalls.length === callsBefore + 1);

    // The egress gate's own records are not the site's: the pending and done
    // records under `.context/approvals/`, and the audit entry each approval or
    // denial leaves (`settlePending`, `approve_action` / `deny_action`). Nothing
    // else under `.context/audit/` is excused, so a site call that wrote one would
    // still be caught.
    const gateRecord = ([key, value]) =>
      key.startsWith(".context/approvals/") ||
      (key.startsWith(".context/audit/") && /"action":"(approve|deny)_action"/.test(String(value?.body ?? "")));
    check(
      "nothing was written to the bucket",
      JSON.stringify([...bucket.objects.entries()].filter((entry) => !gateRecord(entry))) === before,
    );
  } finally {
    restore();
  }

  await runSlowSiteChecks(check);
}

/**
 * A site call reads every page from the bucket and a publish writes a copy of
 * each, so it may take longer than a lookup; and when the gateway does give
 * up, it says it gave up rather than calling the control plane unavailable.
 * On 2026-10-09 a seven-page site's status, check and publish all failed as
 * "control plane unavailable: request failed" because the scan outlasted the
 * 8-second lookup timeout, and the agent went hunting an outage.
 */
async function runSlowSiteChecks(check) {
  const timeouts = [];
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...rest) => {
    timeouts.push(ms);
    // Fire at once, so the abort is exercised without waiting for it.
    return realSetTimeout(fn, 0, ...rest);
  };
  const hang = (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
    });
  const env = { CONTROL_PLANE_URL: "https://control-plane.example.test", GATEWAY_SECRET: "s".repeat(32) };
  let siteError = null;
  try {
    await createControlPlane(env, { fetchImpl: hang }).site("cat_token", "ws_site", { action: "status" });
  } catch (error) {
    siteError = error;
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
  check("a site call waits longer than a lookup does",
    CONTROL_PLANE_SITE_TIMEOUT_MS > CONTROL_PLANE_TIMEOUT_MS && timeouts.includes(CONTROL_PLANE_SITE_TIMEOUT_MS));
  check("a call the gateway gave up on says it timed out, not that the request failed",
    siteError instanceof ControlPlaneError && siteError.reason === "timed out");

  let failError = null;
  try {
    await createControlPlane(env, { fetchImpl: async () => { throw new TypeError("network"); } }).site("cat_token", "ws_site", { action: "status" });
  } catch (error) {
    failError = error;
  }
  check("a request that fails outright still says the request failed",
    failError instanceof ControlPlaneError && failError.reason === "request failed");

  const slow = { site: async () => { throw new ControlPlaneError("timed out"); } };
  const status = await toolSiteAction(slow, { path: "website/index.md", site: { action: "status" } });
  const publish = await toolSiteAction(slow, { path: "website/index.md", site: { action: "publish", draft: DRAFT } });
  const oneCall = await toolSiteAction(slow, { path: "website/index.md", site: { action: "publish" } });
  const textOf = (result) => result?.content?.[0]?.text ?? "";
  check("a slow status is reported as slow, not as an outage",
    status.isError && textOf(status).includes("took too long") && !textOf(status).includes("unavailable"));
  check("a slow publish says it may have landed and how to find out",
    publish.isError && textOf(publish).includes("may or may not have landed") && textOf(publish).includes('action: "history"'));
  check("a one-call publish whose status was too slow says nothing was published",
    oneCall.isError && textOf(oneCall).includes("nothing was published"));

  const broken = { site: async () => { throw new ControlPlaneError("status 500", 500); } };
  let rethrown = null;
  try {
    await toolSiteAction(broken, { path: "website/index.md", site: { action: "status" } });
  } catch (error) {
    rethrown = error;
  }
  check("any other control-plane failure is still raised as one", rethrown instanceof ControlPlaneError);
}
