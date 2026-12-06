/**
 * Pages drawn with the app's own components (`page-frame/components/`, behind
 * `pages.context-style`; Dev2, 2026-12-06: "these mocks quite literally look
 * the same ... our port over to creating custom components").
 *
 * Every block kind a page can hold is either drawn by an app component or
 * named in `MISSING`, the list of components still to build, so a new kind
 * cannot slip in drawn only by the old HTML renderer without anyone seeing it.
 *
 * Sabotage record (applied, suite run, named test observed failing, reverted):
 *  1. "contacts" added to MISSING too → "each kind is drawn one way".
 *  2. `.pg-vote` HTML used for vote (its line removed from NodeView) → "every block kind is drawn or listed".
 *  3. The components build's outfile renamed → "the frame loads the components".
 */
import { describe, expect, test } from "@jest/globals";
import { readFileSync } from "node:fs";
import path from "node:path";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const render = require("@context/shared/src/texShared/pages/render.cjs") as {
  BLOCK_NAMES: string[];
  renderNodeHtml: (node: unknown, options?: { open?: Set<string>; me?: string | null }) => { html: string; boxes: unknown[] };
};
// eslint-disable-next-line @typescript-eslint/no-require-imports
const pages = require("@context/shared/src/texShared/pages/parse.cjs") as { parsePage: (source: string) => { nodes: { type: string; kind?: string }[] } };

const source = readFileSync(path.join(__dirname, "..", "page-frame", "components", "PageApp.tsx"), "utf8");
const missing = JSON.parse((/export const MISSING = (\[[^\]]*\])/.exec(source) ?? [])[1] ?? "[]") as string[];
const drawn = [...source.matchAll(/node\.kind === "([a-z]+)"\) return </g)].map((m) => m[1]);

describe("pages on the app's components", () => {
  test("every block kind is drawn or listed", () => {
    for (const kind of render.BLOCK_NAMES) expect([kind, drawn.includes(kind) || missing.includes(kind)]).toEqual([kind, true]);
  });

  test("each kind is drawn one way", () => {
    expect(drawn.filter((kind) => missing.includes(kind))).toEqual([]);
    expect(drawn.length).toBeGreaterThanOrEqual(5);
  });

  test("a listed kind is still drawn, by the shared renderer, with its words escaped", () => {
    const page = pages.parsePage("# T\n\n```chart\n- <b>x</b>: 3\n```\n");
    const node = page.nodes.find((n) => n.type === "block");
    const { html } = render.renderNodeHtml(node);
    expect(html).not.toContain("<b>x</b>");
    expect(html).toContain("&lt;b&gt;");
  });

  test("the frame loads the components, and uses them only in Context's look", () => {
    const build = readFileSync(path.join(__dirname, "..", "..", "..", "scripts", "build-page-frame.mjs"), "utf8");
    expect(build).toContain('outfile: path.join(OUT, "components.js")');
    const entry = readFileSync(path.join(__dirname, "..", "page-frame", "entry.js"), "utf8");
    expect(entry).toContain("const app = state.contextStyle ? componentsReady() : undefined;");
    expect(entry).toContain('componentsScript.src = "./components.js";');
  });
});
