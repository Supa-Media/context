/** Agent Mail's address (Seyi, 2026-12-22): what it says, and that it is read back as the same thing. */

import { describe, expect, test } from "@jest/globals";
import { mailAddressFrom, mailHref, mailSlugFrom, MAIL_HOME, readBack } from "../../features/console/mailPage/mailAddress";
import { routeForPath } from "../../features/console/nav";

const NOTE = "inbox/mail/direct/ada--marlow.md";
const at = (more: object) => ({ ...MAIL_HOME, ...more });

describe("what an address says", () => {
  test("the workspace, the note, and what is open in it", () => {
    expect(mailHref("harbor")).toBe("/mail/harbor");
    expect(mailHref("harbor", at({ note: NOTE }))).toBe(`/mail/harbor/${NOTE}`);
    expect(mailHref("harbor", at({ view: "asks", note: NOTE, thread: "t_8f2a" }))).toBe(`/mail/harbor/${NOTE}?view=asks&thread=t_8f2a`);
    expect(mailHref("harbor", at({ find: "slip way" }))).toBe("/mail/harbor?q=slip%20way");
  });

  test("is read back as it was written, whatever the note is called", () => {
    for (const address of [
      at({ note: NOTE, thread: "t_mq6p", page: "projects/slipway/plan.md" }),
      at({ view: "team", note: "bots/marlow/mail/ada & bram.md" }),
      at({ view: "asks", note: "projects/100% done/naïve #2.md" }),
      at({ view: "tex" }),
      at({ view: "closed", note: NOTE, thread: "t_8f2a" }),
      at({ to: "@ada" }),
      at({ to: "pos-14", find: "" }),
      at({ find: "a?b&c=d #e %2F" }),
    ])
      expect(readBack(address)).toEqual(address);
  });

  test("a console address with one word changed opens the same note", () => {
    expect(mailAddressFrom({ slug: "harbor", note: ["projects", "slipway", "plan"] }).note).toBe("projects/slipway/plan.md");
    expect(mailSlugFrom("/mail/@Harbor/projects/plan")).toBe("harbor");
    expect(mailSlugFrom("/console/harbor/projects/plan")).toBeNull();
    expect(routeForPath("/mail/harbor/projects/plan")).toEqual({ kind: "context", slug: "harbor", view: "browse" });
  });

  test("anything that isn't one of these is dropped, never guessed at", () => {
    expect(mailAddressFrom({ note: ["..", "..", "secrets.md"] }).note).toBeNull();
    expect(mailAddressFrom({ note: ["a.md"], page: "../../secrets.md" }).page).toBeNull();
    expect(mailAddressFrom({ note: ["a.md"], thread: "01a2:t_8f2a" }).thread).toBeNull();
    expect(mailAddressFrom({ view: "admin", thread: "t_8f2a", to: "a b" })).toEqual(MAIL_HOME);
    expect(mailAddressFrom({ q: "x".repeat(5_000) }).find).toHaveLength(200);
  });
});
