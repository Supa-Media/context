/**
 * Old page links point at the page, or the note it became — never at the page's copy in the archive (SUPA-286).
 *
 * `convert_pages` keeps each original at `<archive>/pages/<same path>`, so a bare `[[lunch.page]]` used to match the
 * copy's name and open the archived original. The name index now keys a copy by the page path it keeps, and once
 * the page has moved the copy's name finds the note the page became.
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as app from "../../../packages/shared/src/links.ts";
import * as sharedRewrite from "../../../packages/shared/src/linkRewrite.ts";
import * as gateway from "../src/links.js";
import * as gatewayRewrite from "../src/links.js";

const NOTE = "areas/plans/dinner.md";
const LUNCH = "areas/plans/lunch.md";
const OLD = "areas/plans/lunch.page.md";
const COPY = `archive/pages/${OLD}`;

for (const [name, links] of [["shared", app], ["gateway", gateway]]) {
  test(`${name}: an archived page copy is keyed by the page path it keeps, not by its own`, () => {
    assert.equal(links.pageCopyOriginal(COPY), OLD);
    assert.equal(links.pageCopyOriginal(`5-archive/pages/${OLD}`), OLD);
    assert.equal(links.pageCopyOriginal(`old/pages/${OLD}`, ["old"]), OLD);
    assert.equal(links.pageCopyOriginal("projects/pages/lunch.page.md"), null);
    const byName = links.indexByName([NOTE, LUNCH, COPY]);
    assert.deepEqual(byName.get("lunch.page"), [OLD]);
    assert.deepEqual(byName.get("lunch"), [LUNCH]);
    assert.equal(byName.get(COPY), undefined);
  });

  test(`${name}: a bare old page name resolves to the old page path, never the archive copy`, () => {
    const byName = links.indexByName([NOTE, LUNCH, COPY]);
    for (const target of ["lunch.page", "lunch.page.md"]) {
      const link = target.endsWith(".md") ? { kind: "inline", target } : { kind: "wiki", target };
      assert.equal(links.resolveLink(link, NOTE, byName), OLD, target);
    }
  });

  test(`${name}: an old page name with its copy hidden finds the note the page became`, () => {
    const byName = links.indexByName([NOTE, LUNCH]);
    assert.equal(links.resolveLink({ kind: "wiki", target: "lunch.page" }, NOTE, byName), LUNCH);
    assert.equal(links.resolveLink({ kind: "inline", target: "lunch.page.md" }, NOTE, byName), LUNCH);
  });

  test(`${name}: a page that is still a page wins over its name and its copy`, () => {
    const byName = links.indexByName([NOTE, OLD, COPY]);
    assert.equal(links.resolveLink({ kind: "wiki", target: "lunch.page" }, NOTE, byName), OLD);
  });
}

for (const [name, links, engine] of [["shared", app, sharedRewrite], ["gateway", gateway, gatewayRewrite]]) {
  test(`${name}: moving a page rewrites a bare old page link even with its archive copy present`, () => {
    const after = [NOTE, "areas/plans/lunch-2.md", COPY];
    const byName = links.indexByName(after.map((path) => (path === "areas/plans/lunch-2.md" ? OLD : path)));
    const text = "see [[lunch.page]] and [it](./lunch.page.md)";
    const renamed = engine.rewriteLinks(text, {
      fromPath: NOTE,
      toPath: NOTE,
      renames: new Map([[OLD, "areas/plans/lunch-2.md"]]),
      byName,
      names: links.indexByName(after),
    });
    assert.notEqual(renamed, null);
    assert.equal(renamed.text, "see [[lunch-2]] and [it](./lunch-2.md)");
  });
}
