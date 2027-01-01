/**
 * @jest-environment jsdom
 */
/** A form drawn in a note reads out each question's own wording (`ask:`), and its name where it has none. */
import { expect, test } from "@jest/globals";
import { FormWidget, readFence } from "../features/console/files/formBlock";
import { formChoicesFor } from "../features/console/files/formComplete";

const FORM = ["```form", "id: team", "responses: data/team/answers.csv", "layout: table", "fields:", '  - { name: people_away, type: number, ask: "How many people are <b>away</b>?" }', "  - { name: what_else, type: line, max: 80, required: true }", "```"].join("\n");

test("the label is the question, drawn as text, and the name stays the field's", () => {
  const dom = new FormWidget({ from: 0, to: FORM.length, line: 1, ...readFence(FORM) }, null).toDOM();
  const labels = [...dom.querySelectorAll("label")];
  expect(labels.map((label) => label.textContent)).toEqual(["How many people are <b>away</b>?", "what else · required"]);
  expect(dom.querySelector("b")).toBeNull();
  expect(labels[0]!.htmlFor).toBe("cm-form-team-people_away");
});

test("the editor offers the key", () => {
  expect(formChoicesFor({ kind: "field-key" }).map((choice) => choice.label)).toContain("ask");
});
