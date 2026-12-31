import { describe, expect, it } from "vitest";
import { runInNewContext } from "node:vm";
import { FIRST_TOUCH_SCRIPT, withPublicFirstTouch } from "./publicFirstTouch";
import { firstTouchFromLocation, signupChannelOf } from "../../../packages/shared/src/signupChannel";

function capture(href: string, referrer: string, existing?: string) {
  let stored = existing ?? null;
  runInNewContext(FIRST_TOUCH_SCRIPT, { URL, location: { href }, document: { referrer }, localStorage: { getItem: () => stored, setItem: (_: string, value: string) => { stored = value; } } });
  return JSON.parse(stored!);
}
describe("public landing first touch", () => {
  it("preserves a search visit through navigation using the app's sanitization", () => {
    const href = "https://context.lc/guides/example?utm_source=NEWS&utm_medium=organic";
    const referrer = "https://www.google.com/search?q=private";
    const touch = capture(href, referrer);
    expect(touch).toEqual(firstTouchFromLocation(href, referrer, ["context.lc", "www.context.lc", "tex.lc", "www.tex.lc", "staging.context.lc", "tex-staging.context.lc"]));
    expect(signupChannelOf(touch)).toBe("search");
    expect(JSON.stringify(touch)).not.toContain("private");
  });
  it("keeps an existing first touch and ignores own referrers", () => {
    expect(capture("https://context.lc/writing", "https://www.google.com/", '{"path":"/invite"}')).toEqual({ path: "/invite" });
    expect(capture("https://context.lc/writing", "https://context.lc/guides")).toEqual({ path: "/writing" });
    expect(capture("https://context.lc/compare/mem", "")).toEqual({ path: "/compare" });
  });
  it("classifies guide and writing landings by their actual source", () => {
    expect(signupChannelOf(capture("https://context.lc/guides/example", ""))).toBe("direct");
    expect(signupChannelOf(capture("https://context.lc/guides/example", "https://news.ycombinator.com/"))).toBe("other");
    expect(signupChannelOf(capture("https://context.lc/writing", "https://www.google.com/search"))).toBe("search");
    expect(signupChannelOf(capture("https://context.lc/writing", ""))).toBe("direct");
    expect(signupChannelOf(capture("https://context.lc/guides/example", "https://x.com/post"))).toBe("social");
    expect(signupChannelOf(capture("https://context.lc/guides/example", ""), { invited: true })).toBe("invite");
  });
  it("adds the script to HTML without disturbing the page", async () => {
    const response = await withPublicFirstTouch(new Response("<head></head><body>guide</body>"), "GET");
    expect(await response.text()).toContain('<script src="/first-touch.js" defer></script></head>');
  });
});
