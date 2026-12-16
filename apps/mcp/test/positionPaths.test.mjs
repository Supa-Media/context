import assert from "node:assert/strict";
import { test } from "node:test";

import { folderOfSeat, isPositionNotePath, positionNotePath, positionSlugOf, preferFolders, samePositionNote } from "../src/projects/positionPaths.js";

test("a position note is <slug>/about.md, or a flat <slug>.md not yet moved", () => {
  assert.equal(positionNotePath("cto"), "organization/positions/cto/about.md");
  assert.equal(positionSlugOf("organization/positions/cto/about.md"), "cto");
  assert.equal(positionSlugOf("organization/positions/cto.md"), "cto");
  for (const path of ["organization/positions/cto/lessons/x.md", "organization/positions/cto/MEMORY.md", "organization/positions/a/b/about.md", "organization/cto.md", "organization/positions/Cto.md", null])
    assert.equal(isPositionNotePath(path), false, String(path));
});

test("a note moved into its folder is the same note; another slug is not", () => {
  assert.ok(samePositionNote("organization/positions/cto.md", "organization/positions/cto/about.md"));
  assert.ok(!samePositionNote("organization/positions/cto.md", "organization/positions/coo/about.md"));
  assert.ok(!samePositionNote("organization/positions/cto.md", undefined));
  assert.ok(samePositionNote(undefined, undefined));
});

test("the folder wins over a flat note of the same slug", () => {
  const paths = ["organization/positions/a.md", "organization/positions/a/about.md", "organization/positions/b.md"];
  assert.deepEqual(preferFolders(paths), ["organization/positions/a/about.md", "organization/positions/b.md"]);
});

test("a seat's memory folder follows its note's slug, then its slug alias, then its ID", () => {
  assert.equal(folderOfSeat({ id: "pos-3", path: "organization/positions/cto/about.md", aliases: ["old"] }), "cto");
  assert.equal(folderOfSeat({ id: "pos-3", path: "organization/positions/cto.md" }), "cto");
  assert.equal(folderOfSeat({ id: "pos-3", aliases: ["cto"] }), "cto");
  assert.equal(folderOfSeat({ id: "pos-9" }), "pos-9");
});
