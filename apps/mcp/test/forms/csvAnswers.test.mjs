/**
 * A form whose `responses:` names a `.csv` (forms cut A2): the answers are a
 * sheet. Pure checks first (the round trip under hostile text, the header
 * guard, a person's own columns kept, the formula escape), then the same
 * scenario through the worker: an editor saves the form and the empty sheet is
 * created, a member submits, edits and votes, and the sheet reads back as a
 * sheet. Old `.md` answer files are untouched by this and keep their own checks.
 */

import { call, EDITOR_TOKEN, MEMBER_TOKEN, OWNER_TOKEN, pairs, parseFormBlocks, parseResponsesFile, renderResponsesFile } from "./fixtures.mjs";
import { emptyResponsesFile } from "../../src/forms.js";
import { escapeSheetValue, unescapeSheetValue } from "../../src/forms/csvResponses.js";
import { parseSheet } from "../../src/sheets/csv.js";

const SIGNUP_NOTE = [
  "```form",
  "id: serve",
  "responses: 3-resources/serve/serve.csv",
  "layout: table",
  "submit: member",
  "edit_own: true",
  "votes: named",
  "fields:",
  "  - { name: name, type: line, max: 120, required: true }",
  "  - { name: phone, type: line, max: 40 }",
  "  - { name: notes, type: text, max: 4000 }",
  "```",
].join("\n");

function configOf(note) {
  return parseFormBlocks(note)[0].config;
}

export async function runFormCsvAnswersChecks(check, harness) {
  const config = configOf(SIGNUP_NOTE);
  check("csv answers: a form may name a .csv for its answers", !!config && config.responses.endsWith(".csv"));
  const refused = parseFormBlocks(SIGNUP_NOTE.replace("serve.csv", "serve.json"))[0];
  check("...and still refuses any other kind of file", !refused.config && /\.csv/.test(refused.error || ""));

  /* -- the empty sheet and the header guard ------------------------------- */

  const empty = emptyResponsesFile(config);
  check("csv answers: an empty sheet is the header row alone", empty === "Id,By,At:date,name,phone,notes,Votes\n");
  const emptyParsed = parseResponsesFile(empty, config);
  check("...which reads back as no answers", Array.isArray(emptyParsed.responses) && emptyParsed.responses.length === 0);
  check(
    "csv answers: somebody's own sheet is never written into",
    /first columns must be Id, By, At/.test(parseResponsesFile("name,phone\nAda,1\n", config).error || "")
  );
  check(
    "...nor one whose rows are not answers",
    /not a response id/.test(parseResponsesFile("Id,By,At\nhello,@x,2026-12-04T10:00Z\n", config).error || "")
  );
  check(
    "...nor one that would lose a cell on rewrite",
    /does not read back whole/.test(
      parseResponsesFile("Id,By,At:date,name,name\nr-00000001,@a,2026-12-04T10:00Z,x,y\n", config).error || ""
    )
  );

  /* -- the round trip under hostile text ---------------------------------- */

  const hostile = [
    "=HYPERLINK(\"http://x\",\"y\")",
    "+cmd|' /C calc'!A0",
    "-2+3+cmd|' /C calc'!A0",
    "@SUM(1,2)",
    "'already quoted",
    "''twice",
    "\tleading tab",
    "a, b, \"c\"\nsecond line\r\nthird",
    " padded ",
    "r-00000002,@forged,2026-01-01T00:00Z",
    "",
  ];
  const responses = hostile.map((value, index) => ({
    id: `r-${String(index).padStart(8, "0")}`,
    by: "@dan",
    at: "2026-12-04T16:00Z",
    values: { name: value, phone: "+1 (555) 010-2030", notes: value },
    votes: index % 2 ? ["@dan", "@ed"] : [],
    extra: {},
  }));
  const rendered = renderResponsesFile(config, responses);
  const back = parseResponsesFile(rendered, config);
  check("csv answers: hostile values read back", !back.error && back.responses.length === hostile.length);
  check(
    "...every one exactly as submitted",
    !back.error && back.responses.every((response, i) => response.values.name === hostile[i] && response.values.notes === hostile[i])
  );
  check("...with no forged row", !back.error && back.responses.every((response) => response.by === "@dan"));
  check("...and the votes as cast", !back.error && back.responses[1].votes.join(",") === "@dan,@ed");
  check("...and the round trip closes on the text", !back.error && renderResponsesFile(config, back.responses, back) === rendered);
  check("...and a phone number is stored as typed", !back.error && /\+1 \(555\) 010-2030/.test(rendered) && !/'\+1/.test(rendered));
  const cells = parseSheet(rendered).rows.map((row) => row.name);
  check(
    "csv answers: no stored cell starts like a formula a spreadsheet would run",
    cells.every((cell) => !/^[=@\t\r]/.test(cell) && !/^[+-](?![\d\s().-]*$)/.test(cell))
  );
  check(
    "...and the escape reverses for every first character",
    ["'", "''", "'=", "=", "-", "-5", "+x", "x'"].every((value) => unescapeSheetValue(escapeSheetValue(value)) === value)
  );

  /* -- a person's own columns survive a rewrite --------------------------- */

  const personEdited =
    "Id,By,At:date,name:text:w220,Role:select,phone,notes,Votes\n" +
    "r-0000000a,@dan,2026-12-04T16:00Z,Ada,Usher,+1 555,,\n";
  const edited = parseResponsesFile(personEdited, config);
  check("csv answers: a sheet with a column of the person's own still reads", !edited.error);
  const appended = renderResponsesFile(
    config,
    [...edited.responses, { id: "r-0000000b", by: "@ed", at: "2026-12-04T16:05Z", values: { name: "Bo" }, votes: [] }],
    edited
  );
  check(
    "...and a new answer keeps their column, its type and the width they set",
    appended.startsWith("Id,By,At:date,name:text:w220,Role:select,phone,notes,Votes\n") &&
      appended.includes("r-0000000a,@dan,2026-12-04T16:00Z,Ada,Usher,+1 555,,\n") &&
      appended.includes("r-0000000b,@ed,2026-12-04T16:05Z,Bo,,,,\n")
  );

  if (!harness) return;
  const { bucket, env } = harness;

  /* -- through the worker ------------------------------------------------- */

  const wrote = await call(env, EDITOR_TOKEN, "write_note", {
    path: "3-resources/serve.md",
    content: SIGNUP_NOTE,
    visibility: "team",
    confirm_team_publish: true,
  });
  check("csv answers: an editor saves a form whose answers go to a sheet", !wrote.isError);
  check(
    "...and the empty sheet is created for them",
    /response file created: 3-resources\/serve\/serve\.csv/.test(wrote.text) &&
      bucket.text("3-resources/serve/serve.csv") === "Id,By,At:date,name,phone,notes,Votes\n"
  );
  // Steve Jobs, 2026-12-04 (option a): a new answers sheet is the owners' alone, though its folder is the team's.
  check(
    "csv answers: the new sheet is private, so a member cannot read it",
    (await call(env, MEMBER_TOKEN, "read_note", { path: "3-resources/serve/serve.csv" })).text === "not found"
  );
  check(
    "...while an owner can",
    !(await call(env, OWNER_TOKEN, "read_note", { path: "3-resources/serve/serve.csv" })).isError
  );

  const submitted = await call(env, MEMBER_TOKEN, "submit_form", {
    path: "3-resources/serve.md",
    values: pairs({ name: "=1+1", phone: "+1 555 010 2030", notes: "Sundays\nboth services" }),
  });
  check("csv answers: a member submits to it", !submitted.isError);
  const id = /submitted: (r-[0-9a-f]{8})/.exec(submitted.text)?.[1];
  const sheet = parseSheet(bucket.text("3-resources/serve/serve.csv") || "");
  check(
    "...and the answer is a row of the sheet, under their name",
    sheet.errors.length === 0 && sheet.rows.length === 1 && sheet.rows[0].Id === id && sheet.rows[0].By === "@dan"
  );
  check("...with the formula-looking answer stored inert", sheet.rows[0]?.name === "'=1+1");

  const updated = await call(env, MEMBER_TOKEN, "update_submission", {
    path: "3-resources/serve.md",
    response_id: id,
    values: pairs({ name: "Dan", phone: "+1 555 010 2030", notes: "Sundays\nboth services" }),
  });
  const voted = await call(env, MEMBER_TOKEN, "vote_form", { path: "3-resources/serve.md", response_id: id });
  const after = parseResponsesFile(bucket.text("3-resources/serve/serve.csv") || "", configOf(SIGNUP_NOTE));
  check(
    "csv answers: editing and voting rewrite the row in place",
    !updated.isError && !voted.isError && !after.error && after.responses.length === 1 &&
      after.responses[0].values.name === "Dan" && after.responses[0].values.notes === "Sundays\nboth services" &&
      after.responses[0].votes.join(",") === "@dan"
  );
}
