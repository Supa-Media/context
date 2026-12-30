/** The markdown the public pages are written in. */
import { describe, expect, it } from "vitest";
import { headingId, markdownToHtml } from "./markdown";

describe("markdownToHtml", () => {
  it("draws a table, with marks inside its cells", () => {
    expect(markdownToHtml("| Note | Page |\n| --- | --- |\n| `index` | <b> |\n")).toBe(
      "<table><thead><tr><th>Note</th><th>Page</th></tr></thead><tbody><tr><td><code>index</code></td><td>&lt;b&gt;</td></tr></tbody></table>",
    );
  });

  it("keeps a line that only looks like a table as words", () => {
    expect(markdownToHtml("| not a table\nnext")).toBe("<p>| not a table next</p>");
  });

  it("puts the indented lines under a list item inside that item", () => {
    expect(markdownToHtml("1. **One**\n   Words.\n\n   ```\n   a\n     b\n   ```\n2. Two\n\nAfter")).toBe(
      '<ol><li><strong>One</strong><p>Words.</p>\n<div class="code"><pre><code>a\n  b</code></pre></div></li><li>Two</li></ol>\n<p>After</p>',
    );
  });

  it("names a section by its words", () => {
    expect(markdownToHtml("## 1. Get the app")).toBe('<h2 id="1-get-the-app">1. Get the app</h2>');
    expect(headingId("4. Style it `yourself` (optional)")).toBe("4-style-it-yourself-optional");
  });
});
