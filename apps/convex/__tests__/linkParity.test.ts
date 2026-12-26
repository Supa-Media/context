import { describe, expect, test } from "vitest";
import * as sharedRewrite from "@context/shared/src/linkRewrite";
import * as sharedLinks from "@context/shared/src/links";
// The gateway is plain JS. `allowJs` lets this resolve; nothing here needs
// its types, and the point of the file is that the two agree at runtime.
import * as gateway from "../../mcp/src/links.js";

/** The app's copy is two files, the gateway's one. */
const shared = { ...sharedLinks, ...sharedRewrite };

/**
 * THE TWO LINK ENGINES AGREE, OR THIS FAILS.
 *
 * There are two copies of the rule that decides what a link points at and how
 * it is rewritten: `packages/shared/src/links.ts` (with `linkRewrite.ts`), used by the control plane
 * and the console, and `apps/mcp/src/links.js`, used by the gateway. The
 * gateway cannot import the first (dependency-free by rule, and
 * `scripts/check-gateway-imports.mjs` requires every specifier in it to be
 * relative) and the mobile app cannot import the second (Metro reaches
 * `@context/shared` and nothing else). This file imports both, which it can do
 * because vitest resolves a relative path and the control plane already reaches
 * into the gateway the same way for the search modules.
 *
 * **A rule with a copy on each side of a boundary is a rule that will drift**
 * (`packages/shared/src/index.ts` says so in its own header), and drift here is
 * not cosmetic: a rename through the app and the same rename through an MCP
 * client would rewrite somebody's notes two different ways, and only one of
 * them would still resolve. So the two are run over one corpus and required to
 * answer identically, at every level — what a body parses to, what a target
 * resolves to, how a target is written back, and what a whole rewrite produces.
 *
 * The corpus is deliberately awkward. Every entry in it is either a shape these
 * buckets actually contain or a shape that has broken a link rewriter before:
 * a fenced block, an unterminated fence, an alias, an embed, an anchor, an
 * attachment, a percent-encoded space, a traversal attempt, a bare name two
 * notes answer to.
 *
 * ## What this does not prove
 *
 * That either copy is *right*. `apps/mcp/test/links.test.mjs` and
 * `fileOps.test.ts` do that, on each side. This proves they are the same,
 * which is the only property neither of those can see.
 */

const NOTE = "1-projects/persistence/overview.md";

const CORPUS = [
  "plain text with no links at all",
  "see [[../../2-products/context-lc/overview]]",
  "see [[2-products/context-lc/overview]]",
  "see [[overview]] and [[unique-name]]",
  "an alias [[../../2-products/context-lc/overview|the app]]",
  "an embed ![[../../2-products/context-lc/overview]]",
  "an anchor [[../../2-products/context-lc/overview#shape]]",
  "a block ref [[../../2-products/context-lc/overview#^abc123]]",
  "inline [label](../../2-products/context-lc/overview.md)",
  "inline titled [label](../../2-products/context-lc/overview.md \"a title\")",
  "inline bracketed [label](<../a note with spaces.md>)",
  "inline encoded [label](../a%20note%20with%20spaces.md)",
  "external [docs](https://context.lc/2-products/context-lc/overview.md)",
  "protocol relative [x](//evil.example/a.md)",
  "mail [x](mailto:someone@example.com)",
  "anchor only [x](#heading)",
  "an attachment ![diagram](../assets/diagram.png)",
  "traversal [[../../../../../etc/passwd]]",
  "encoded traversal [x](%2e%2e/%2e%2e/secrets.md)",
  "```\n[[../../2-products/context-lc/overview]]\n```\nand [[./sibling]]",
  "~~~\n[[a]]\n~~~\n[[./sibling]]",
  "unterminated ```\n[[./sibling]]",
  "a span `[[./sibling]]` and a link [[./sibling]]",
  "empty target [x]()",
  "two on one line [[./sibling]] [[../../2-products/context-lc/overview]]",
  "a sibling [[./sibling]] and a cousin [[../other/thing]]",
  '---\nactor: "[[2-products/context-lc/overview]]"\n---\nfront matter, rooted',
  '---\nactor: "[Bot](../../2-products/context-lc/overview.md)"\n---\nfront matter, relative',
  "---\nactor: [[2-products/context-lc/overview|Bot]]\n---\nfront matter, unquoted",
  "from the root [[/index]], [[/2-products/context-lc/overview#shape|the app]] and [x](/index.md)",
  "loose names [[Eve]], [[Love Thy Neighbor]], [[Unique_Name]] and [[OVERVIEW]]",
];

const NAMES = [
  NOTE,
  "2-products/context-lc/overview.md",
  "3-resources/unique-name.md",
  "1-projects/persistence/sibling.md",
  "1-projects/other/thing.md",
  "2-products/x/overview.md",
  "1-projects/a note with spaces.md",
  "1-projects/persistence/assets/diagram.png",
  "2-areas/people/eve.md",
  "1-projects/love-thy-neighbor.md",
  "index.md",
];

const RENAMES: [string, string][] = [
  ["2-products/context-lc/overview.md", "2-products/contextlc/readme.md"],
  ["1-projects/persistence/sibling.md", "4-archive/2026/sibling.md"],
  ["3-resources/unique-name.md", "3-resources/renamed-name.md"],
  ["2-areas/people/eve.md", "2-areas/people/eve-adams.md"],
  ["index.md", "home.md"],
];

/** Every place the referring note might be, including two it was moved to. */
const REFERRERS = [
  { from: NOTE, to: NOTE },
  { from: NOTE, to: "4-archive/2026/1-projects/persistence/overview.md" },
  { from: NOTE, to: "overview.md" },
];

describe("the shared link engine and the gateway's agree", () => {
  test("both modules export the same surface", () => {
    const surface = [
      "codeRanges",
      "dirOf",
      "expressLink",
      "indexByName",
      "normalizeSegments",
      "parseLinks",
      "relativePath",
      "resolveLink",
      "rewriteLinks",
      "styleOf",
    ];
    for (const name of surface) {
      expect(typeof (shared as Record<string, unknown>)[name], name).toBe("function");
      expect(typeof (gateway as Record<string, unknown>)[name], name).toBe("function");
    }
  });

  test("a body parses to the same links", () => {
    for (const text of CORPUS) {
      expect(shared.parseLinks(text), text).toEqual(gateway.parseLinks(text));
    }
  });

  test("code is masked identically", () => {
    for (const text of CORPUS) {
      expect(shared.codeRanges(text), text).toEqual(gateway.codeRanges(text));
    }
  });

  test("a target resolves to the same note, or to nothing", () => {
    const sharedNames = shared.indexByName(NAMES);
    const gatewayNames = gateway.indexByName(NAMES);
    for (const text of CORPUS) {
      for (const link of shared.parseLinks(text)) {
        expect(
          shared.resolveLink(link, NOTE, sharedNames),
          `${text} → ${link.target}`,
        ).toEqual(gateway.resolveLink(link, NOTE, gatewayNames));
      }
    }
  });

  test("a target is written back the same way", () => {
    for (const text of CORPUS) {
      for (const link of shared.parseLinks(text)) {
        for (const referrer of REFERRERS) {
          for (const [, destination] of RENAMES) {
            expect(
              shared.expressLink(link, referrer.to, destination),
              `${link.target} @ ${referrer.to} → ${destination}`,
            ).toEqual(gateway.expressLink(link, referrer.to, destination));
          }
        }
      }
    }
  });

  // Sabotage, confirmed to fail: leave `%`, `#` or `\s` out of `encodeTarget` on either side.
  test("an inline link to a name holding `#`, `%`, a bracket or a no-break space is written the same way, and opens that note", () => {
    for (const destination of ["3-resources/C# notes.md", "3-resources/50% off.md", "3-resources/a%20b.md", "3-resources/a (b).md", "3-resources/a\u00a0b.md", "3-resources/9.41\u202fAM.md", "C# 5%/<y>.md"]) {
      for (const target of ["./y.md", "2-areas/y.md", "y.md", "./C%23%20y.md#part"]) {
        const written = shared.expressLink({ kind: "inline", target }, NOTE, destination);
        expect(gateway.expressLink({ kind: "inline", target }, NOTE, destination), destination).toBe(written);
        for (const engine of [shared, gateway]) {
          const link = engine.parseLinks(`[x](${written})`)[0] as sharedLinks.Link;
          expect(engine.resolveLink(link, NOTE, engine.indexByName([destination])), written).toBe(destination);
          // Written again from what was written, it is not encoded twice.
          expect(engine.expressLink(link, NOTE, destination)).toBe(written);
        }
      }
    }
  });

  // Sabotage, confirmed to fail: drop the leading slash in either `expressLink`.
  describe("a repair where a folder has a note of the top-level note's name", () => {
    const at = "1-projects/persistence/overview.md";
    const twin = "1-projects/persistence/home.md";
    const cases: [written: string, from: string, to: string, repaired: string][] = [
      ["[[/index]]", "index.md", "home.md", "[[/home]]"],
      ["![[/index#part|start]]", "index.md", "home.md", "![[/home#part|start]]"],
      ["[x](/index.md)", "index.md", "home.md", "[x](/home.md)"],
      ['[x](</index.md#part> "a title")', "index.md", "home.md", '[x](</home.md#part> "a title")'],
      ["[[/2-areas/index]]", "2-areas/index.md", "home.md", "[[/home]]"],
      ["[x](/2-areas/index.md)", "2-areas/index.md", "2-areas/home.md", "[x](/2-areas/home.md)"],
    ];
    test.each(cases)("%s keeps its leading slash and opens the same note", (written, from, to, repaired) => {
      const renames = new Map([[from, to]]);
      const before = [from, twin, at];
      const after = [to, twin, at];
      for (const engine of [shared, gateway]) {
        const answer = engine.rewriteLinks(written, { fromPath: at, toPath: at, renames, byName: engine.indexByName(before) });
        expect(answer).toEqual({ text: repaired, changed: 1 });
        const link = engine.parseLinks(answer!.text)[0] as sharedLinks.Link;
        expect(engine.resolveLink(link, at, engine.indexByName(after))).toBe(to);
      }
      const inbound = { relative: "rooted" as const, names: shared.indexByName(after) };
      expect(shared.rewriteLinks(written, { fromPath: at, toPath: at, renames, byName: shared.indexByName(before), inbound })?.text).toBe(repaired);
    });

    test("a link with no leading slash is written as before", () => {
      const unslashed: typeof cases = [
        ["[[2-areas/index]]", "2-areas/index.md", "2-areas/home.md", "[[2-areas/home]]"],
        ["[x](../../index.md)", "index.md", "home.md", "[x](../../home.md)"],
        ["[[index]]", "index.md", "home.md", "[[home]]"],
      ];
      for (const [written, from, to, repaired] of unslashed) {
        for (const engine of [shared, gateway]) {
          const options = { fromPath: at, toPath: at, renames: new Map([[from, to]]), byName: engine.indexByName([from, twin, at]) };
          expect(engine.rewriteLinks(written, options)?.text, written).toBe(repaired);
        }
      }
    });

    test("only the note holding the link moved: its link from the root is left as written", () => {
      for (const engine of [shared, gateway]) {
        const options = { fromPath: at, toPath: "4-archive/overview.md", renames: new Map<string, string>(), byName: engine.indexByName(["index.md", twin, at]) };
        expect(engine.rewriteLinks("[[/index]] and [x](/index.md)", options)).toBeNull();
      }
    });
  });

  // Sabotage, confirmed to fail: leave `topLevelPath` out of either `rewriteLinks`.
  describe("a note linked from the root by folder, moved to the top level", () => {
    const at = "p/q/me.md";
    const nearer = ["p/q/x.md"];
    const repair = (engine: typeof shared | typeof gateway, written: string, others: string[], from = at) => {
      const names = engine.indexByName(["x.md", from, ...others]);
      const answer = engine.rewriteLinks(written, {
        fromPath: from, toPath: from, renames: new Map([["a/x.md", "x.md"]]), byName: engine.indexByName(["a/x.md", from, ...others]), names,
      });
      const text = answer?.text ?? written;
      return { text, opens: engine.resolveLink(engine.parseLinks(text)[0] as sharedLinks.Link, from, names) };
    };
    const cases: [why: string, written: string, others: string[], repaired: string, from?: string][] = [
      ["a nearer note has the name", "[[a/x]]", nearer, "[[/x]]"],
      ["a nearer note has the name", "[y](a/x.md)", nearer, "[y](../../x.md)"],
      ["two are equally near", "[[a/x]]", ["m/x.md"], "[[/x]]", "r/me.md"],
      ["two are equally near", "[y](a/x.md)", ["m/x.md"], "[y](../x.md)", "r/me.md"],
      ["the bare name would do, but another note has it", "[[a/x]]", ["c/x.md"], "[[/x]]", "n.md"],
      ["the bare name would do, but another note has it", "[y](a/x.md)", ["c/x.md"], "[y](./x.md)", "n.md"],
      ["an alias, a heading and an embed stay", "![[a/x#part|the x]]", nearer, "![[/x#part|the x]]"],
      ["a title and a heading stay", '[y](<a/x.md#part> "t")', nearer, '[y](<../../x.md#part> "t")'],
      ["no other note has the name, so it is written as before", "[[a/x]]", [], "[[x]]"],
      ["no other note has the name, so it is written as before", "[y](a/x.md)", [], "[y](x.md)"],
      ["a link that began with a slash keeps it", "[y](/a/x.md)", nearer, "[y](/x.md)"],
      ["a relative link stays relative", "[[../../a/x]]", nearer, "[[../../x]]"],
    ];
    test.each(cases)("%s: %s", (_why, written, others, repaired, from) => {
      for (const engine of [shared, gateway]) expect(repair(engine, written, others, from)).toEqual({ text: repaired, opens: "x.md" });
    });

    test("moved again, the path a repair wrote still follows", () => {
      for (const engine of [shared, gateway]) {
        const options = { fromPath: at, toPath: at, renames: new Map([["x.md", "b/z.md"]]), byName: engine.indexByName(["x.md", at, ...nearer]), names: engine.indexByName(["b/z.md", at, ...nearer]) };
        expect(engine.rewriteLinks("[[/x]] and [y](../../x.md)", options)?.text).toBe("[[/b/z]] and [y](../../b/z.md)");
      }
    });
  });

  test("a whole rewrite produces the same bytes, and the same count", () => {
    const renames = new Map(RENAMES);
    const sharedNames = shared.indexByName(NAMES);
    const gatewayNames = gateway.indexByName(NAMES);
    let rewrites = 0;
    for (const text of CORPUS) {
      for (const referrer of REFERRERS) {
        const a = shared.rewriteLinks(text, {
          fromPath: referrer.from,
          toPath: referrer.to,
          renames,
          byName: sharedNames,
        });
        const b = gateway.rewriteLinks(text, {
          fromPath: referrer.from,
          toPath: referrer.to,
          renames,
          byName: gatewayNames,
        });
        expect(a, `${text} @ ${referrer.to}`).toEqual(b);
        if (a !== null) rewrites += 1;
      }
    }
    /*
      A corpus that rewrote nothing would pass every assertion above by
      comparing `null` to `null`, twenty-six times, and prove precisely nothing.
      The floor is what makes the equality mean something.
    */
    expect(rewrites).toBeGreaterThan(15);
  });

  test("the low-level helpers agree too", () => {
    const paths = ["", "a", "a/b", "a/b/c.md", "4-archive/2026/x.md"];
    for (const path of paths) {
      expect(shared.dirOf(path), path).toBe(gateway.dirOf(path));
      expect(shared.styleOf(path), path).toBe(gateway.styleOf(path));
      for (const target of paths) {
        expect(shared.relativePath(path, target || "x.md")).toBe(
          gateway.relativePath(path, target || "x.md"),
        );
      }
    }
    for (const segments of [["a", ".."], ["..", "a"], [".", "a"], ["", "a"], ["a", "b", ".."]]) {
      expect(shared.normalizeSegments(segments), segments.join("/")).toEqual(
        gateway.normalizeSegments(segments),
      );
    }
  });
});
