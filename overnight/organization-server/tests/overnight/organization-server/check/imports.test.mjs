// Server step 3, the parts that are safe alone. Each test fails until its step is done; run one with
// `--test-name-pattern`. Position memory is an access guard and stays where it is, so its import is expected here.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const SRC = join(dirname(fileURLToPath(import.meta.url)), "../../../apps/mcp/src");
const files = readdirSync(SRC, { recursive: true }).map((file) => file.split("\\").join("/")).filter((file) => file.endsWith(".js"));
/** Every file of Organization's that a file outside it imports, as `importer -> imported`, the app's registrations aside. */
const crossings = files
  .filter((file) => !file.startsWith("organization/") && !file.startsWith("apps/bindings/"))
  .flatMap((file) => [...readFileSync(join(SRC, file), "utf8").matchAll(/(?:from|import\()\s*["'](\.[^"']+)["']/g)].map(([, to]) => [file, posix.normalize(posix.join(posix.dirname(file), to))]))
  .filter(([, to]) => to.startsWith("organization/"))
  .map(([file, to]) => `${file} -> ${to}`);
const to = (name) => crossings.filter((each) => each.endsWith(` -> organization/${name}`));

/** Moved whole: the new file is there with the same exports, the old one is gone, and nobody names it. */
function moved(name, exported) {
  assert.ok(existsSync(join(SRC, "seats", name)), `seats/${name} is missing`);
  assert.ok(!existsSync(join(SRC, "organization", name)), `organization/${name} is still there`);
  const source = readFileSync(join(SRC, "seats", name), "utf8");
  for (const each of exported) assert.match(source, new RegExp(`^export (async )?(function|const) ${each}\\b`, "m"), each);
  assert.doesNotMatch(source, /from "[^"]*\/organization\//, `seats/${name} imports Organization`);
  const named = files.filter((file) => readFileSync(join(SRC, file), "utf8").includes(`organization/${name}`));
  assert.deepEqual(named, [], `these still name organization/${name}`);
}

test("published chart: Context reads the stored chart from seats/", () => {
  moved("publishedChart.js", ["readPublishedChart"]);
});

test("position numbers: a position keeps its number whichever apps are here, from seats/", () => {
  moved("positionNumbering.js", ["isPositionAbout", "positionNumbersOn", "positionNumberForWrite", "stampPositionNumberAfterSave"]);
});

test("Tex's seat: orient asks for the positions by name", () => {
  assert.deepEqual(to("positionsFromNotes.js"), []);
  assert.match(readFileSync(join(SRC, "orient/texSeat.js"), "utf8"), /appPart\("positionsFromNotes"\)/);
  assert.match(readFileSync(join(SRC, "organization/parts.js"), "utf8"), /positionsFromNotes/);
});

test("after the three, only position memory reaches into Organization", () => {
  assert.deepEqual(crossings, ["tools/notes/positionMemorySave.js -> organization/positionMemory.js"]);
});
