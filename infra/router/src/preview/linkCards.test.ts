import { describe, expect, it } from "vitest";
import { GENERIC_PREVIEW, LINK_CARD_NAMES, linkCardFrom, previewFor, renderPreviewHtml } from "../preview";
import { LINK_CARD_IMAGES } from "../linkCardImages";
import { route } from "../route";

const A = "a".repeat(43);
const B = "b".repeat(43);
const CRAWLER = "facebookexternalhit/1.1";

const picture = (path: string) => previewFor(path).imageUrl?.replace("https://context.lc/og/", "") ?? null;

describe("each kind of link has its own card (Dev, 2026-12-22)", () => {
  it.each([
    [`/signin/${A}`, "Connect your Gmail to Tex", "connect-gmail.png"],
    ["/add-gmail", "Connect your Gmail to Tex", "connect-gmail.png"],
    [`/connect/slack/${A}`, "Connect Slack to Tex", "connect-slack.png"],
    [`/connect/notion/${A}`, "Connect Notion to Tex", "connect-notion.png"],
    [`/invite/${A}`, "You’re invited to a workspace", "invite.png"],
    [`/vault/${A}`, "Open your vault", "vault.png"],
    ["/tex/@nora", "Your Tex page", "tex-page.png"],
    ["/tex/@nora/routines", "Your Tex page", "tex-page.png"],
    ["/tex/group/red-kite", "Your group’s page", "group-page.png"],
    ["/tex", "Approve this computer", "approve-computer.png"],
    [`/connect/planning-center/${A}`, "Connect an app to Tex", null],
    ["/console", "Open in Context", null],
    ["/console/@nora", "Open in Context", null],
    ["/console/@nora/settings", "Open settings", null],
    ["/login", "Sign in to Context", null],
  ])("%s is %s", (path, title, image) => {
    expect(previewFor(path).title).toBe(title);
    expect(picture(path)).toBe(image);
    expect(previewFor(`${path}/`)).toBe(previewFor(path));
  });

  it("a console link's settings page picks its title, and nothing of the query is echoed", () => {
    expect(previewFor("/console/@nora", "integrations").title).toBe("Open your connected apps");
    expect(previewFor("/console/@nora", "profile").title).toBe("Open settings");
    expect(previewFor("/console/@nora", "<script>")).toBe(previewFor("/console/@other", "storage"));
    // Only a console link reads it.
    expect(previewFor("/@nora", "integrations")).toBe(GENERIC_PREVIEW);
    const at = (search: string) => route(new URL(`https://context.lc/console/@nora${search}`), CRAWLER);
    expect(at("?settings=integrations")).toEqual({ kind: "preview", meta: previewFor("/console", "integrations") });
  });

  it("never says whether a link works: every token, handle and group is one card", () => {
    for (const [one, other] of [
      [`/invite/${A}`, `/invite/${B}`],
      [`/vault/${A}`, `/vault/${B}`],
      [`/signin/${A}`, `/signin/${B}`],
      [`/connect/slack/${A}`, `/connect/slack/${B}`],
      [`/connect/planning-center/${A}`, `/connect/made-up/${B}`],
      ["/tex/@nora", "/tex/@nobody-here"],
      ["/tex/group/red-kite", "/tex/group/no-such-chat"],
      ["/console/@nora", "/console/@nobody-here"],
    ] as const) {
      expect(renderPreviewHtml(previewFor(one))).toBe(renderPreviewHtml(previewFor(other)));
      expect(renderPreviewHtml(previewFor(one))).not.toMatch(/a{20}|b{20}|nora|red-kite/);
    }
  });

  it("anything of another shape is the plain card, title only", () => {
    for (const path of ["/invite", "/invite/short", "/vault", "/signin", "/tex/ask", "/tex/group", `/connect/__proto__/${A}`, "/connect/google", "/nope"]) {
      expect(previewFor(path)).toBe(GENERIC_PREVIEW);
    }
    expect(previewFor(`/connect/constructor/${A}`).title).toBe("Connect an app to Tex");
    expect(renderPreviewHtml(GENERIC_PREVIEW)).not.toContain("og:image");
  });
});

describe("the pictures are served", () => {
  it.each(LINK_CARD_NAMES)("%s is a 1200 x 630 PNG", (name) => {
    expect(route(new URL(`https://context.lc/og/${name}.png`), CRAWLER)).toEqual({ kind: "link-card", name });
    const head = new DataView(LINK_CARD_IMAGES[name].slice(0, 24));
    expect(head.getUint32(0)).toBe(0x89504e47);
    expect([head.getUint32(16), head.getUint32(20)]).toEqual([1200, 630]);
  });

  it("no other name is one", () => {
    expect(linkCardFrom("/og/card.png")).toBeNull();
    expect(linkCardFrom("/og/connect-planning-center.png")).toBeNull();
  });
});
