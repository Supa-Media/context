/**
 * `/gateway/site` `screenshot` with `unpublished` — A PICTURE OF THE SAVED PAGE.
 *
 *  1. It is drawn from the saved page, layout and stylesheet, while visitors
 *     still get the published ones, and nothing is published by looking.
 *  2. Only an owner's or editor's connection gets it, and a note the site may
 *     not publish is as absent from it as from the site.
 *  3. The parts that changed are named, so a picture can start at them.
 *  4. The document runs no script, and a refusal spends no budget.
 */

import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../../_generated/api";
import { changedParts } from "../../functions/lib/websites/siteDraftPicture";
import { SITE_SHOTS_PER_HOUR } from "../../functions/lib/websites/siteShots";
import { addMember, createUser, gatewayPost } from "../fixtures.helpers";
import { fixture, publish, writeNote } from "../website.helpers";
import { bodyOf, registerClient, seedConnectedClient, token } from "./fixtures.helpers";

vi.setConfig({ testTimeout: 30_000 });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const EDITOR = token("draft_picture_editor");
const MEMBER = token("draft_picture_member");
const CLIENT = "mcp_client_draft_picture";
const ABOUT = "---\ntitle: About\nlayout: card\n---\n\n# About\n\nOld words.\n\n## Photos\n\nNone yet.\n";
const LAYOUT = (tag: string) => `\`\`\`html\n<section class="${tag}">{ content }</section>\n\`\`\``;

async function draftFixture() {
  vi.stubEnv("APP_ORIGIN", "https://context.lc");
  const f = await fixture();
  const editor = await createUser(f.t, "draft-editor@example.invalid");
  await addMember(f.t, f.workspaceId, editor, "editor", f.owner);
  f.backend.seed("website/index.md", "---\ntitle: Home\n---\n\n# Welcome\n");
  f.backend.seed("website/about.md", ABOUT);
  f.backend.seed("website/card.html.md", LAYOUT("first"));
  await publish(f);
  await registerClient(f.t, CLIENT);
  const scopes = ["context:read", "context:write"];
  await seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId: editor, clientId: CLIENT, accessToken: EDITOR, scopes });
  await seedConnectedClient(f.t, { workspaceId: f.workspaceId, userId: f.member, clientId: CLIENT, accessToken: MEMBER, scopes });
  return f;
}
type F = Awaited<ReturnType<typeof draftFixture>>;
type Answer = { url: string | null; address: string | null; html?: string; draft?: string; changed?: string[]; shownAsText?: string[]; message?: string } | null;

async function picture(f: F, accessToken: string, path: string): Promise<Answer> {
  const response = await gatewayPost(f.t, "/gateway/site", { accessToken, expectedWorkspaceId: f.workspaceId, action: "screenshot", path, unpublished: true });
  return (await bodyOf(response)).site as Answer;
}
const visit = (f: F) => f.t.action(api.functions.websites.resolvePage, { handle: "atlas", routePath: "/about" });

describe("/gateway/site screenshot, unpublished", () => {
  test("the saved words and layout are drawn, and visitors still get the published page", async () => {
    const f = await draftFixture();
    await writeNote(f, "website/about.md", ABOUT.replace("None yet.", "Three new photos."));
    await writeNote(f, "website/card.html.md", LAYOUT("second"));
    const shot = (await picture(f, EDITOR, "/about"))!;
    expect(shot).toMatchObject({ url: "https://context.lc/@atlas/about", address: "/about", changed: ["", "Photos"], shownAsText: [] });
    expect(shot.html).toContain("Three new photos.");
    expect(shot.html).toContain('class="second"');
    expect(shot.draft).toMatch(/^[0-9a-f]{16}$/);
    const page = await visit(f);
    expect(page.kind === "page" && page.markdown).toContain("None yet.");
    expect(JSON.stringify(page)).not.toContain("second");
  });

  test("a page never published, a draft included, is drawn before it has an address", async () => {
    const f = await draftFixture();
    await writeNote(f, "website/soon.md", "---\ntitle: Soon\ndraft: true\n---\n\nComing.\n");
    const shot = (await picture(f, EDITOR, "/soon"))!;
    expect(shot.html).toContain("Coming.");
    expect(shot.changed).toEqual([""]);
  });

  test("a part the address has to ask for is hidden, as it is for a visitor", async () => {
    const f = await draftFixture();
    await writeNote(f, "website/thanks.html.md", '```html\n<p data-context-if="sent">Thanks</p>\n```');
    await writeNote(f, "website/about.md", ABOUT.replace("layout: card", "layout: thanks"));
    const shot = (await picture(f, EDITOR, "/about"))!;
    expect(shot.html).toContain('data-context-if="sent"');
    expect(shot.html).toContain('[data-context-if]:not([data-context-if*="!"]){display:none!important}');
  });

  test("code visitors would read as words is named, and nothing in the page can run", async () => {
    const f = await draftFixture();
    await writeNote(f, "website/about.md", `${ABOUT}\n<marquee>Hello</marquee>\n\n<script>alert(1)</script>\n`);
    const shot = (await picture(f, EDITOR, "/about"))!;
    expect(shot.shownAsText!.length).toBeGreaterThan(0);
    expect(shot.html).not.toMatch(/<script/i);
    expect(shot.html).toMatch(/Content-Security-Policy" content="default-src /);
    expect(shot.html).not.toContain("script-src");
  });

  test("a member's connection gets the bare null, and a note held back is not drawn or named", async () => {
    const f = await draftFixture();
    expect(await picture(f, MEMBER, "/about")).toBeNull();
    await writeNote(f, "website/plans.md", "---\ntitle: Plans\n---\n\nSecret plans.\n");
    const { setTier } = await import("../rowAccess.helpers");
    await setTier(f.t, { workspaceId: f.workspaceId, path: "website/plans.md", visibility: "private" });
    const held = (await picture(f, EDITOR, "/plans"))!;
    expect(held).toMatchObject({ url: null, message: "No saved page has the address /plans. A site check lists the addresses." });
    expect(JSON.stringify(held)).not.toContain("Secret");
  });

  test("the hour's budget is shared with live pictures, and a page that isn't there spends none", async () => {
    const f = await draftFixture();
    await picture(f, EDITOR, "/nope");
    await f.t.run(async (ctx) => {
      const rows = await ctx.db.query("rateLimits").collect();
      expect(rows.filter((row) => JSON.stringify(row).includes("site.screenshot"))).toHaveLength(0);
    });
    expect((await picture(f, EDITOR, "/about"))!.url).not.toBeNull();
    expect(SITE_SHOTS_PER_HOUR).toBe(60);
  });
});

describe("which parts changed", () => {
  const page = (body: string) => `---\ntitle: A\n---\n\n${body}`;
  test("headings are named by their words, the top is empty, and code is not a heading", () => {
    const before = page("Intro\n\n## **One** part\n\na\n\n## Two\n\nb\n");
    expect(changedParts(before, before)).toEqual([]);
    expect(changedParts(before, before.replace("\na\n", "\nc\n"))).toEqual(["One part"]);
    expect(changedParts(before, before.replace("Intro", "Hello").replace("\nb\n", "\nd\n"))).toEqual(["", "Two"]);
    expect(changedParts(before, before.replace("title: A", "title: B"))).toEqual([""]);
    expect(changedParts(before, `${before}\n\`\`\`\n# not a heading\n\`\`\`\n`)).toEqual(["Two"]);
    expect(changedParts(null, `${before}`)).toEqual([""]);
    expect(changedParts(before, `${before}\n## snake_case [link](https://example.com) \\*x\n\nc\n`)).toEqual(["snake_case link *x"]);
    expect(changedParts(null, before)).toEqual([""]);
  });
});
