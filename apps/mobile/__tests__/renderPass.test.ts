import { describe, expect, it } from "@jest/globals";
import { consolePath, isRenderLanding, takeRenderPass } from "../features/renderPage/renderPass";

/** The `/render` page's reading of what the page-picture browser handed it (`features/renderPage/renderPass.ts`). */
describe("takeRenderPass", () => {
  const pass = "b".repeat(64);

  it("reads the pass and the page once, and takes them off the window", () => {
    const scope: { __CONTEXT_RENDER__?: unknown } = { __CONTEXT_RENDER__: { pass, to: "/console/@ada?map=1" } };
    expect(takeRenderPass(scope)).toEqual({ pass, to: "/console/@ada?map=1" });
    expect(scope.__CONTEXT_RENDER__).toBeUndefined();
    expect(takeRenderPass(scope)).toBeNull();
  });

  it("nothing handed, a malformed pass or a page outside the console is nothing", () => {
    expect(takeRenderPass(undefined)).toBeNull();
    expect(takeRenderPass({})).toBeNull();
    expect(takeRenderPass({ __CONTEXT_RENDER__: { pass: "nope", to: "/console/@ada" } })).toBeNull();
    expect(takeRenderPass({ __CONTEXT_RENDER__: { pass, to: "https://evil.example/" } })).toBeNull();
  });

  it("a console path cannot lead off the app", () => {
    for (const bad of ["//evil.example", "/signin", "/console/\\x", "/console/\nx", 3]) expect(consolePath(bad)).toBeNull();
  });
});

/** The page `/render` loads next answers `shown` itself: only in the page-picture browser, signed in, on the console. */
describe("isRenderLanding", () => {
  const marker = { __CONTEXT_RENDER__: { pass: "b".repeat(64), to: "/console/@ada?map=1" } };

  it("the console page the browser went on to, once signed in", () => {
    expect(isRenderLanding({ ...marker }, "/console/@ada", true)).toBe(true);
  });

  it("not a person's own browser, not before the session is in, not off the console, not twice", () => {
    expect(isRenderLanding({}, "/console/@ada", true)).toBe(false);
    expect(isRenderLanding(undefined, "/console/@ada", true)).toBe(false);
    expect(isRenderLanding({ ...marker }, "/console/@ada", false)).toBe(false);
    expect(isRenderLanding({ ...marker }, "/render", true)).toBe(false);
    expect(isRenderLanding({ ...marker }, "/login", true)).toBe(false);
    expect(isRenderLanding({ ...marker, __contextRender: { state: "refused" } }, "/console/@ada", true)).toBe(false);
  });
});
