/**
 * The loading family of the UI standardization (SUPA-337, SUPA-336): screens moved onto the kit's Loading
 * stay there. Each file here once drew its own ActivityIndicator; it now draws `Loading`, which says what is
 * waiting and stays quiet for the first moment (UI/UX guide, section 7). The family is now at zero: no
 * screen draws a raw spinner. A pane or a list draws `Loading`; a button, or a few words, draws `Busy`.
 */
import { describe, expect, it } from "@jest/globals";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MOVED = [
  "features/console/orgApp/OrgApp.tsx",
  "features/console/trash/TrashPage.tsx",
  "features/tex/conversations/ConversationsList.tsx",
  "features/tex/history/HistoryFileView.tsx",
  "features/tex/history/TexHistoryLines.tsx",
  "features/tex/page/TexHistoryPage.tsx",
  "features/tex/page/TexJobPage.tsx",
  "features/tex/page/TexLists.tsx",
  "features/tex/page/TexMachinesPage.tsx",
  "features/tex/page/TexPageBody.tsx",
];

const root = join(__dirname, "..");

describe("screens moved onto the kit Loading", () => {
  it.each(MOVED)("%s draws the kit Loading, never its own spinner", (file: string) => {
    const source = readFileSync(join(root, file), "utf8");
    expect(source).not.toMatch(/\bActivityIndicator\b/);
    expect(source).toMatch(/from "(\.\.\/)+design\/components\/Loading"/);
  });

  // A blank view is not a spinner, so the rule above never caught it: the Organization app drew nothing while it read.
  it("the Organization app's first wait is a pane Loading, not a blank page", () => {
    const app = readFileSync(join(root, "features/console/orgApp/OrgApp.tsx"), "utf8");
    expect(app).toContain('<Loading place="pane" words="Loading the organization" testID="org-app-loading" />');
  });

  it("no screen draws the platform's spinner", () => {
    const sources = ["app", "features"].flatMap((dir) =>
      readdirSync(join(root, dir), { recursive: true, encoding: "utf8" })
        .filter((file) => /\.tsx?$/.test(file))
        .map((file) => join(dir, file)),
    );
    expect(sources.length).toBeGreaterThan(500);
    expect(sources.filter((file) => /<ActivityIndicator\b/.test(readFileSync(join(root, file), "utf8")))).toEqual([]);
  });

  it("the asks list's first wait fills its column, so the pane Loading sits mid-height", () => {
    const app = readFileSync(join(root, "features/console/agentMail/MailApp.tsx"), "utf8");
    expect(app).toMatch(/place\?\.kind === "asks" && state\.asks\.sections === null && styles\.waitFill/);
    const styles = readFileSync(join(root, "features/console/agentMail/parts/appStyles.ts"), "utf8");
    expect(styles).toMatch(/waitFill: \{ flexGrow: 1 \}/);
  });

  it("the Tex page's first wait fills the page, so the pane Loading sits mid-height", () => {
    const body = readFileSync(join(root, "features/tex/page/TexPageBody.tsx"), "utf8");
    expect(body).toMatch(/const waiting = overview === null && page\.phase !== "notYours" && page\.phase !== "failed";/);
    expect(body).toMatch(/waiting \? styles\.waitFill : null/);
    expect(body).toMatch(/waitFill: \{ flexGrow: 1 \}/);
  });

  it("each Tex list's wait names its list", () => {
    const lists = readFileSync(join(root, "features/tex/page/TexLists.tsx"), "utf8");
    expect(lists).not.toMatch(/Loading the list/);
    for (const words of ["Loading Tex's thinking", "Loading this week", "Loading the advisor's asks", "Loading the email checks"]) {
      expect(lists).toContain(`waiting="${words}"`);
    }
  });

  it("the History page and file wait mid-pane; the hub's box keeps the line wait", () => {
    const lines = readFileSync(join(root, "features/tex/history/TexHistoryLines.tsx"), "utf8");
    expect(lines).toContain('<Loading words="Loading the history" place={wait} />');
    expect(lines).toMatch(/wait = "line"/);
    const file = readFileSync(join(root, "features/tex/history/HistoryFileLines.tsx"), "utf8");
    expect(file).toContain('<HistoryState history={history} wait="pane">');
  });
});
