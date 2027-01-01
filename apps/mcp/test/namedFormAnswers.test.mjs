// A form's answers held to named people: an editor named only to view them changes nobody else's answer, over a
// connected AI (`src/tools/forms/responses.js` `viewOnly`), as they can't save the answers note itself.
import assert from "node:assert/strict";
import test from "node:test";
import { emptyResponsesFile, parseFormBlocks } from "../src/forms.js";
import { READER_NAMES } from "../src/privacy/engine.js";
import { toolRetractSubmission, toolSubmitForm, toolUpdateSubmission } from "../src/tools/forms/tools.js";

const TOKEN = "@#answers01";
const FORM = "```form\nid: bugs\nresponses: hr/answers.md\nlayout: table\nsubmit: member\nedit_own: true\nfields:\n  - { name: summary, type: line, max: 120, required: true }\n```\n";
const values = (value) => [{ field: "summary", value }];

function world() {
  const held = new Map([["notes/form.md", FORM], ["hr/answers.md", emptyResponsesFile(parseFormBlocks(FORM)[0].config)]]);
  let etag = 1;
  const store = {
    capabilities: { conditionalWrite: true },
    async get(key) { return held.has(key) ? { etag: String(etag), text: async () => held.get(key) } : null; },
    async head(key) { return held.has(key) ? { etag: String(etag) } : null; },
    async put(key, body) { held.set(key, String(body)); etag += 1; return { etag: String(etag) }; },
    async delete(key) { held.delete(key); },
    async list({ prefix = "" } = {}) { return { objects: [...held.keys()].filter((key) => key.startsWith(prefix)).map((key) => ({ key })), truncated: false }; },
  };
  const as = (name, names) => ({ store: { ...store, actor: { name, role: "editor" } }, rules: Object.assign([{ prefix: "notes", vis: "team" }, { prefix: "hr", vis: TOKEN }], { [READER_NAMES]: new Set(names) }) });
  return { as, answers: () => held.get("hr/answers.md") };
}
const run = async (tool, who, args) => await tool(who.store, "team", who.rules, new Map(), { path: "notes/form.md", ...args });

test("an editor named to view answers sends and changes their own, and nobody else's", async () => {
  const w = world();
  const olu = w.as("@olu", [TOKEN]);
  const sent = await run(toolSubmitForm, olu, { values: values("Hers") });
  const response_id = /submitted: (\S+)/.exec(sent.content[0].text)[1];
  assert.notEqual((await run(toolUpdateSubmission, olu, { response_id, values: values("Hers again") })).isError, true);
  const ben = w.as("@ben", [TOKEN]);
  assert.match((await run(toolUpdateSubmission, ben, { response_id, values: values("His") })).content[0].text, /permission denied/);
  assert.match((await run(toolRetractSubmission, ben, { response_id })).content[0].text, /permission denied/);
  assert.match(w.answers(), /Hers again/);
  assert.notEqual((await run(toolRetractSubmission, w.as("@ben", [TOKEN, `${TOKEN}!edit`]), { response_id })).isError, true);
  assert.doesNotMatch(w.answers(), /Hers again/);
});

test("an answer asks the workspace's object to catch its meaning index up, behind the response", async () => {
  const deferred = [];
  let builds = 0;
  const olu = world().as("@olu", [TOKEN]);
  Object.assign(olu.store, {
    defer: (work) => void deferred.push(work),
    objectMeaning: { meaningBuild: async () => ((builds += 1), { served: true, waiting: 0 }) },
  });
  assert.notEqual((await run(toolSubmitForm, olu, { values: values("Hers") })).isError, true);
  await Promise.all(deferred);
  assert.equal(builds, 1);
});
