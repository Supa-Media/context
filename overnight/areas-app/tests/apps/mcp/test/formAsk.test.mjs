// A form question's own wording: `ask:` beside the short name that stays its column.
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseFormBlocks, renderFormBlock } from "../src/forms.js";

const block = (field) => ["```form", "id: team", "responses: data/team/answers.csv", "layout: table", "fields:", `  - ${field}`, "```"].join("\n");
const read = (field) => parseFormBlocks(block(field))[0];

test("a question keeps its wording, commas, colons and quotes included", () => {
  for (const ask of ["How many people are away?", "Good, or slipping: which?", 'What does "done" mean?', "[Anything] {else}?", "a\\b"]) {
    const rendered = renderFormBlock({ id: "team", responses: "data/team/answers.csv", layout: "table", submit: "member", fields: [{ name: "away", type: "number", required: false, ask }] });
    assert.equal(rendered.error, undefined);
    const { config, error } = parseFormBlocks(rendered.text)[0];
    assert.equal(error, undefined);
    assert.equal(config.fields[0].ask, ask);
    assert.equal(renderFormBlock(config).text, rendered.text);
  }
});

test("a question without one reads as it always did", () => {
  assert.deepEqual(read("{ name: away, type: number }").config.fields, [{ name: "away", type: "number", required: false }]);
  assert.equal(renderFormBlock(read("{ name: away, type: number }").config).text.includes("ask"), false);
});

test("an empty, too long or broken wording is refused by name", () => {
  assert.equal(read('{ name: away, type: number, ask: "" }').error, '"away": ask is the question in words');
  assert.equal(read('{ name: away, type: number, ask: "  " }').error, '"away": ask is the question in words');
  assert.equal(read("{ name: away, type: number, ask: [a, b] }").error, '"away": ask is the question in words');
  assert.equal(read(`{ name: away, type: number, ask: "${"x".repeat(201)}" }`).error, '"away": ask may be at most 200 characters');
  assert.equal(read(`{ name: away, type: number, ask: "${"x".repeat(200)}" }`).error, undefined);
  const render = (ask) => renderFormBlock({ id: "a", responses: "b.csv", layout: "table", submit: "member", fields: [{ name: "away", type: "number", ask }] }).error;
  assert.equal(render("one\nvotes: named"), '"away": ask may not contain a line break');
  assert.equal(render(""), '"away": ask is the question in words');
});
