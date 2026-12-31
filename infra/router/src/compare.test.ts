/** The comparison pages: drawn like the guides, listed everywhere they should be, and honest about where they came from. */

import { describe, expect, it } from "vitest";
import { LLMS_FULL_TEXT } from "./agentDocs";
import { COMPARE_LINES, COMPARE_PAGES } from "./compare";
import { publicPageFor, publicPageResponse } from "./publicPages";
import { route } from "./route";

const read = (path: string) => publicPageResponse(publicPageFor(path)!, "GET").text();

describe.each(COMPARE_PAGES)("$path", ({ path, title, description, markdown }) => {
  const other = /^# Context vs (.+)$/m.exec(markdown)![1]!;

  it("has its own title and description, and its markdown beside it", async () => {
    const html = await read(path);
    expect(html).toContain(`<title>${title}</title>`);
    expect(html).toContain(`<meta name="description" content="${description}">`);
    expect(html).toContain(`<link rel="canonical" href="https://context.lc${path}">`);
    expect(html).toContain(`<h1>Context vs ${other}</h1>`);
    expect(html).not.toMatch(/\*\*|\]\(/);
    expect(await read(`${path}.md`)).toBe(markdown);
    expect(LLMS_FULL_TEXT).toContain(markdown);
    expect(route(new URL(`https://context.lc${path}/`), "Mozilla/5.0 Safari/605.1.15")).toEqual({ kind: "public-page", page: publicPageFor(path) });
  });

  it("names every row and column of its table", async () => {
    const table = /<table class="vs">[\s\S]*?<\/table>/.exec(await read(path))![0];
    expect([...table.matchAll(/<th scope="col">([^<]+)/g)].map((match) => match[1])).toEqual(["Context", other]);
    for (const row of table.split("<tr>").slice(2)) expect(row).toMatch(/^<th scope="row">[^<]+<\/th><td>.+<\/td><td>.+<\/td><\/tr>/);
  });

  it("says when to pick something else, and links the pages it was checked on, with the date", () => {
    expect(markdown).toMatch(/^## Pick (?!Context).+ if$/m);
    expect(markdown).toMatch(/Checked on [A-Z][a-z]+ \d{1,2}, 20\d\d, on .+’s own pages: \[.+\]\(https:/);
  });

  it("is linked from the guides page", async () => {
    const guides = await read("/guides");
    expect(guides).toContain(`<a href="${path}">Context vs ${other}</a>`);
    expect(guides).toContain(COMPARE_LINES[path]!);
  });
});

it("an address that is no comparison is no page", () => {
  for (const path of ["/compare", "/compare/evernote", "/compare/mem/x"]) expect(publicPageFor(path)).toBeNull();
});
