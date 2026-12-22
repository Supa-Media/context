/**
 * The note reader's text (`apps/mobile/public/note-reader-text.js`): one block for every line of the note, as the
 * app's editor draws it, so nothing moves when the editor takes over; and never a note's own HTML or a script address.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SOURCE = readFileSync(join(__dirname, "..", "..", "..", "apps", "mobile", "public", "note-reader-text.js"), "utf8");

interface TextApi {
  inline(raw: string): string;
  split(markdown: string): { front: string[]; body: string };
  properties(front: string[]): { key: string; value: string }[];
  textHtml(body: string, options?: { writable?: boolean; under?: string; hidden?: boolean }): string;
  firstHeading(body: string): string | null;
}

const text = ((): TextApi => {
  const module = { exports: {} as TextApi };
  new Function("module", SOURCE)(module);
  return module.exports;
})();

const line = (html: string) => `<div class="nr-l">${html}</div>`;
const html = (md: string) => text.textHtml(md);

describe("one block for each line", () => {
  it("keeps every source line and every blank one", () => {
    expect(html("One\nTwo\n\nThree")).toBe(line("One") + line("Two") + line("") + line("Three"));
  });

  it("draws headings, code and rules as single lines", () => {
    expect(html("## Two ##")).toBe(line('<span class="nr-h2">Two</span>'));
    expect(html("---")).toBe(line('<span class="nr-rule">---</span>'));
    const code = line('<span class="nr-code">&lt;b&gt;x&lt;/b&gt;</span>') + line("");
    // The editor hides the fences, but keeps the first one's line when it names a language.
    expect(html("```\n<b>x</b>\n\n```")).toBe(code);
    expect(html("```js\n<b>x</b>\n\n```")).toBe(line('<span class="nr-code">js</span>') + code);
  });

  it("hangs a list item from its marker, by the characters the editor counts", () => {
    const columns = (md: string) => [...html(md).matchAll(/data-columns="(\d+)"/g)].map((match) => Number(match[1]));
    expect(columns("- one\n  - nested\n1. first\n12. twelfth\n- [ ] task")).toEqual([2, 4, 3, 4, 4]);
    expect(columns("- one\ncarried on\n\nafter")).toEqual([2, 2]);
  });

  it("writes no style attribute, which the page's policy refuses", () => {
    expect(html("- one\n> [!note] A\n> b\n\n|a|b|\n|-|-:|\n|1|2|\n- [x] done")).not.toContain("style=");
  });

  it("puts the chips' room under the title, or first when the text has none", () => {
    expect(text.textHtml("\n# T\nA", { under: "<U>" })).toBe(line("") + line('<span class="nr-h1">T</span>') + "<U>" + line("A"));
    // Hidden front matter takes the row's place at the top, so a note with no title has none (`propertySlot.ts`).
    expect(text.textHtml("A", { under: "<U>", hidden: true })).toBe(line("A"));
    expect(text.textHtml("# T", { under: "<U>", hidden: true })).toContain("<U>");
    expect(text.textHtml("A\n# T", { under: "<U>" })).toBe("<U>" + line("A") + line('<span class="nr-h1">T</span>'));
  });

  it("draws a table with the handles' room only where it can be written", () => {
    const md = "| a | b |\n| - | -: |\n| 1 | x \\| y |";
    expect(html(md)).toContain('<tr><td>1</td><td class="nr-right">x | y</td></tr>');
    expect(html(md)).not.toContain("nr-gutter");
    expect(text.textHtml(md, { writable: true })).toContain('<td class="nr-gutter"></td><td>1</td>');
  });

  it("holds room for a picture or a drawing, and never shows its source", () => {
    expect(html("![[paste-1.png|300]]")).toBe('<div class="nr-l nr-image"></div>');
    expect(html("```mermaid\ngraph TD\n```")).toBe('<div class="nr-l nr-drawn"></div>');
  });

  it("draws a quote and a callout by the line", () => {
    expect(html("> a\n> b").match(/nr-quote/g)).toHaveLength(2);
    expect(html("> [!warning] Mind\n> it")).toBe(
      '<div class="nr-l nr-callout nr-first"><span class="nr-badge"><i></i>Warning<s>\u00b7</s></span><b>Mind</b></div><div class="nr-l nr-callout nr-last">it</div>',
    );
  });
});

describe("the words", () => {
  it("draws the inline marks", () => {
    expect(text.inline("A **bold** and *soft* `x` ~~gone~~ ==lit==")).toBe("A <strong>bold</strong> and <em>soft</em> <code>x</code> <del>gone</del> <mark>lit</mark>");
    expect(text.inline("[a `b` **c**](d.md)")).toContain(">a <code>b</code> <strong>c</strong></a>");
    expect(text.inline("2 \\* 3 \\* 4")).toBe("2 * 3 * 4");
  });

  it("names a note link as the editor does: its alias, else the last part of its path", () => {
    expect(text.inline("[[folder/note|Shown]] [[folder/note]]")).toBe('<span class="nr-wiki">Shown</span> <span class="nr-wiki">note</span>');
  });

  it("leaves a comment's marker out", () => {
    expect(text.inline("a <!--c:ab12-->b<!--/c:ab12--> c")).toBe("a b c");
  });
});

describe("the front matter", () => {
  it("is split off with the blank lines under it, and counted as the Properties row counts it", () => {
    const parts = text.split('---\ntitle: "A: b"\nstatus: doing\n---\n\n# A');
    expect(parts.body).toBe("# A");
    expect(text.properties(parts.front)).toEqual([{ key: "title", value: "A: b" }, { key: "status", value: "doing" }]);
    expect(text.split("---\nnever closed").body).toBe("---\nnever closed");
  });

  it("finds the first heading outside a fence", () => {
    expect(text.firstHeading("```\n# no\n```\nx\n# Yes #")).toBe("Yes");
    expect(text.firstHeading("## Two only")).toBeNull();
  });
});

describe("a note cannot put anything of its own in the page", () => {
  it("escapes every piece of HTML it holds, wherever it stands", () => {
    const evil = '<img src=x onerror="alert(1)">';
    const places = [evil, `# ${evil}`, `- ${evil}`, `- [ ] ${evil}`, `> ${evil}`, `> [!note] ${evil}`, `> [!note]\n> ${evil}`, `|${evil}|b|\n|-|-|\n|${evil}|${evil}|`,
      "```\n" + evil + "\n```", "`" + evil + "`", `**${evil}**`, `[${evil}](https://example.test)`, `[[${evil}]]`, `[[a|${evil}]]`, `![[${evil}]]x`, `==${evil}==`, `<u>${evil}</u>`, `\\<img src=x onerror="alert(1)">`];
    for (const place of places) {
      const out = html(place);
      expect(out, place).not.toMatch(/<img|<script/);
      expect(out, place).not.toContain('onerror="');
    }
  });

  it("lets only http, mailto and relative links through, with rel=noopener", () => {
    expect(text.inline("[a](https://example.test/x_y_z)")).toBe('<a href="https://example.test/x_y_z" rel="noopener noreferrer" target="_blank">a</a>');
    expect(text.inline("[a](other.md)")).toContain('href="other.md"');
    for (const bad of ["javascript:alert(1)", "JaVaScRiPt:alert(1)", "data:text/html,x", "vbscript:x", "//evil.test/x", "\u0001javascript:alert(1)", "java\u0000script:alert(1)"]) {
      expect(text.inline(`[click](${bad})`)).not.toMatch(/<a|href/);
    }
  });

  it("cannot break out of a link's attribute, or forge what was set aside", () => {
    expect(text.inline('[x](https://example.test/"onmouseover="alert(1))')).not.toMatch(/"onmouseover="/);
    expect(text.inline('https://example.test/"onmouseover="alert(1)')).not.toMatch(/"onmouseover="/);
    expect(text.inline("\u00000\u0000 `a`")).toBe("0 <code>a</code>");
  });
});
