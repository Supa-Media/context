/** Which links in mail are notes, and which are somebody else's page (`data/noteLinks.ts`). */

import { describe, expect, test } from "@jest/globals";
import { noteLinks } from "../../../../packages/mail/screens/app/data/noteLinks";

const links = noteLinks({ slug: "harbor", paths: ["areas/money/May Report.md", "team/tide-logbook/about.md", "projects/plan.md"], origins: ["http://localhost:8081"] });
const at = (href: string) => {
  const page = links.read(href);
  return page === null ? null : page.workspace === undefined ? page.path : `@${page.workspace}/${page.path}`;
};

describe("read", () => {
  test.each([
    ["https://context.lc/console/@harbor/areas/money/may-report.md", "areas/money/May Report.md"],
    ["https://context.lc/console/@harbor?note=projects%2Fplan.md", "projects/plan.md"],
    ["https://context.lc/note/@harbor/projects/plan.md", "projects/plan.md"],
    ["https://context.lc/mail/harbor/projects/plan.md", "projects/plan.md"],
    ["http://localhost:8081/console/@harbor/projects/plan.md", "projects/plan.md"],
    ["/console/@harbor/projects/plan.md", "projects/plan.md"],
    ["context://note/@harbor/projects/plan.md", "projects/plan.md"],
    ["https://context.lc/console/@harbor/team/tide-logbook", "team/tide-logbook/about.md"],
    ["https://context.lc/console/@lagoon/projects/quay.md", "@lagoon/projects/quay.md"],
  ])("%s is a note", (href, path) => expect(at(href)).toBe(path));

  test.each([
    "https://example.com/console/@harbor/projects/plan.md",
    "https://context.lc.example.com/note/@harbor/projects/plan.md",
    "https://context.lc@example.com/note/@harbor/projects/plan.md",
    "https://example.com\\\\@context.lc/note/@harbor/projects/plan.md",
    "//example.com/note/@harbor/projects/plan.md",
    "javascript:alert(1)//context.lc/note/@harbor/projects/plan.md",
    "https://context.lc/note/@harbor/..%2f..%2fsecret.md",
    "https://context.lc/note/@harbor/.context/collaboration/x.md",
    "https://context.lc/console/@harbor/settings",
    "https://context.lc/console/@harbor/settings/billing",
    "https://context.lc/pricing",
  ])("%s is not", (href) => expect(at(href)).toBeNull());

  test("a mail thread is a place in the mailbox, and a named comment is kept", () => {
    expect(links.read("https://context.lc/mail/harbor/inbox/mail/direct/a--b/d.md?thread=t_1")!.address).toMatchObject({ note: "inbox/mail/direct/a--b/d.md", thread: "t_1" });
    expect(links.read("https://context.lc/console/@harbor/projects/plan.md?comment=q7r2")!.comment).toBe("q7r2");
  });
});

describe("link", () => {
  test("a wiki link and a path to a note here become links; a name that is no note stays words", () => {
    expect(links.link("See [[projects/plan]].")).toContain("](https://context.lc/note/@harbor/projects/plan.md)");
    expect(links.link("See [[Nothing Here]] and [x](./gone.md).")).toBe("See [[Nothing Here]] and [x](./gone.md).");
    expect(links.link("[tide](https://example.com/a)")).toBe("[tide](https://example.com/a)");
  });
});
