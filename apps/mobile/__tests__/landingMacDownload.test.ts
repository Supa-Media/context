import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SHELF_CSS } from "../features/landing/shelfCss";

/**
 * "Download for Mac" in the homepage's top bar (Dev2, 2026-12-29: "the
 * download button should be in the top nav bar"). It is one address,
 * `/download/mac`, which the router answers with the newest dmg
 * (`infra/router/src/download.ts`), and it never shows on a phone, which
 * cannot install a Mac app.
 */
const PAGE = readFileSync(join(__dirname, "../features/landing/ShelfPage.web.tsx"), "utf8");
const BAR = PAGE.slice(PAGE.indexOf("<nav"), PAGE.indexOf("</nav>"));
const ROUTER = readFileSync(join(__dirname, "../../../infra/router/src/download.ts"), "utf8");

describe("the homepage bar's Mac download", () => {
  test("links the router's stable address, not a release with a version in it", () => {
    expect(BAR).toMatch(/<a className="sp-mac" href="\/download\/mac">\s*Download for Mac\s*<\/a>/);
    expect(BAR).not.toMatch(/github\.com|\d+\.\d+\.\d+/);
    expect(ROUTER).toContain('"/download/mac":');
  });

  test("is hidden unless there is a mouse, so a phone never shows it", () => {
    expect(SHELF_CSS).toContain(".sp-nav .sp-mac{display:none;");
    expect(SHELF_CSS).toContain("@media (hover:hover) and (pointer:fine){.sp-nav .sp-mac{display:flex}}");
  });
});
