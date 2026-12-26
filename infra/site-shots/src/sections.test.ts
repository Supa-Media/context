import { parseHTML } from "linkedom";
import { describe, expect, it } from "vitest";
import type { BrowsePage } from "./browse";
import { FRAME_REF_BASE } from "./frames";
import { MAX_ELEMENTS, snapshot } from "./reading";

/** The real snapshot source over real markup; linkedom has no layout, so everything is drawn 10 by 10. */
function pageOf(html: string): BrowsePage {
  const { document, HTMLElement } = parseHTML(`<html><body>${html}</body></html>`);
  Object.defineProperty(HTMLElement.prototype, "getBoundingClientRect", { configurable: true, value: () => ({ width: 10, height: 10 }) });
  const location = new URL("https://en.wikipedia.org/wiki/Walkman");
  return {
    evaluate: async (source: string) =>
      source.includes("data-tex-ref")
        ? new Function("document", "location", "getComputedStyle", "CSS", `return ${source}`)(document, location, () => ({ visibility: "visible", display: "block", cursor: "auto" }), { escape: String })
        : false,
  } as unknown as BrowsePage;
}

const link = (name: string) => `<li><a href="https://en.wikipedia.org/wiki/${name.replace(/ /g, "_")}">${name}</a></li>`;

describe("a long page's sections", () => {
  /*
    Staging, 2026-12-24: "click the first link under See also" on Wikipedia's
    Walkman opened the section's second link. Its links sat around the
    300 a reading kept, past it on some loads, and nothing said where a section starts.
  */
  it("numbers a section past the 300th link and says which link it starts at", async () => {
    const before = Array.from({ length: 305 }, (_, i) => link(`Page ${i}`)).join("");
    const { elements } = await snapshot(pageOf(`<ul>${before}</ul><h2>See also</h2><ul>${link("Discman")}${link("List of Sony Walkman products")}</ul>`));
    const first = elements.find((element) => element.section === "See also");
    expect(first).toMatchObject({ ref: 306, label: "Discman", href: "https://en.wikipedia.org/wiki/Discman" });
    expect(elements.find((element) => element.ref === 307)).not.toHaveProperty("section");
  });

  it("keeps headings with nothing between them, and drops one that only repeats its link or sits inside one", async () => {
    const { elements } = await snapshot(
      pageOf(`<h2>History</h2><h3>Origins</h3>${link("Sony")}<h3><a href="https://a.example/x">A result</a></h3><a href="https://a.example/y"><h3>A card</h3></a>${link("Last")}`),
    );
    expect(elements.map((element) => [element.label, element.section])).toEqual([
      ["Sony", "History / Origins"],
      ["A result", undefined],
      ["A card", undefined],
      ["Last", undefined],
    ]);
  });

  // Reviews of #1630: a focusable main or tab panel lost its headings, so its links fell under the one before.
  it("starts a section at a heading inside a focusable container, but not inside a clickable card", async () => {
    const { elements } = await snapshot(
      pageOf(
        `<main tabindex="0"><h2>Overview</h2>${link("First")}<div role="tabpanel" tabindex="0"><h2>Pricing</h2>${link("Plans")}</div>` +
          `<div onclick="go()"><h3>A card</h3><p>More words</p></div>${link("Last")}</main>`,
      ),
    );
    expect(elements.filter((element) => element.kind === "link").map((element) => [element.label, element.section])).toEqual([
      ["First", "Overview"],
      ["Plans", "Pricing"],
      ["Last", undefined],
    ]);
  });

  it("keeps the page's numbers below its frames'", () => {
    expect(MAX_ELEMENTS).toBeLessThan(FRAME_REF_BASE);
  });
});
