/**
 * Forms cut A2 through the control plane: a form whose `responses:` names a
 * `.csv` keeps its answers as a sheet, on the path the console and a collect
 * link both submit through (`runFormAction`). The pure checks and the gateway
 * path are in `apps/mcp/test/forms/csvAnswers.test.mjs`; the decision is
 * `docs/decisions/forms/answers-sheet.md`.
 */

import { describe, expect, test } from "vitest";
import { compileWebsiteRoutes } from "@context/shared";
import { api } from "../_generated/api";
import { asUser } from "./fixtures.helpers";
import { FORM_BLOCK, RESPONSES, bodyOf, fixture, rewriteForm, submit } from "./keyedFixture.forms.helpers";
import { readNoteAs } from "./readNoteAs.helpers";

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

  // Steve Jobs, 2026-12-04 (option a): a new answers sheet is the owners' alone, though its folder is the team's.
  test("the new sheet is private: a member cannot open it, an owner can, and submitting still lands", async () => {
    const f = await fixture();
    await rewriteForm(f, FORM_BLOCK.replace(`responses: ${RESPONSES}`, `responses: ${SHEET}`));
    const read = (who: typeof f.owner) =>
      readNoteAs(asUser(f.t, who), { workspaceId: f.workspaceId, path: SHEET });
    await expect(read(f.member)).rejects.toThrow();
    await expect(read(f.owner)).resolves.toMatchObject({ path: SHEET });
    await submit(f, f.member, { summary: "Search is slow" });
    expect((await bodyOf(f, SHEET))?.trimEnd().split("\n")).toHaveLength(2);
  });

  // A site serves pages (`.md`) only: an answers sheet put in `website/` is never an address, and being private it
  // is outside every publication's clearance besides (the test above).
  test("a site never serves an answers sheet", () => {
    const compiled = compileWebsiteRoutes(["website/index.md", "website/signup/signup.csv", "website/signup.csv"], { code: true });
    expect(compiled.routes.map((route) => route.objectKey)).toEqual(["website/index.md"]);
  });
});
