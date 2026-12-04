/**
 * Forms cut A2 through the control plane: a form whose `responses:` names a
 * `.csv` keeps its answers as a sheet, on the path the console and a collect
 * link both submit through (`runFormAction`). The pure checks and the gateway
 * path are in `apps/mcp/test/forms/csvAnswers.test.mjs`; the decision is
 * `docs/decisions/forms/answers-sheet.md`.
 */

import { describe, expect, test } from "vitest";
import { FORM_BLOCK, RESPONSES, bodyOf, fixture, rewriteForm, submit } from "./keyedFixture.forms.helpers";

describe("answers kept as a sheet (forms cut A2)", () => {
  const SHEET = "1-projects/feedback/answers.csv";

  test("a form naming a .csv gets an empty sheet, and a submission is a row of it", async () => {
    const f = await fixture();
    await rewriteForm(f, FORM_BLOCK.replace(`responses: ${RESPONSES}`, `responses: ${SHEET}`));
    const empty = await bodyOf(f, SHEET);
    expect(empty?.split("\n")[0].startsWith("Id,By,At:date,")).toBe(true);

    await submit(f, f.member, { summary: "=HYPERLINK(\"x\")", area: "app" });
    await submit(f, f.other, { summary: "Search is slow" });
    const lines = (await bodyOf(f, SHEET))?.trimEnd().split("\n") ?? [];
    expect(lines).toHaveLength(3);
    // Stored inert for a spreadsheet, and attributed from the session.
    expect(lines[1]).toContain("@alan");
    expect(lines[1]).toContain("'=HYPERLINK");
    expect(lines[2]).toContain("@linus");
  });
});
