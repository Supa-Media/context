/** Agent Mail's address (Seyi, 2026-12-22): what it says, and that it is read back as the same thing. */

import { describe, expect, test } from "@jest/globals";
import { mailAddressFrom, mailHref, mailParamsAt, mailSlugFrom, MAIL_HOME, readBack } from "../../../../packages/mail/screens/page/mailAddress";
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
      at({ view: "asks", note: "rv-0123456789abcdef0123456789abcdef" }),
      at({ to: "@ada" }),
      at({ to: "pos-14", find: "" }),
      at({ find: "a?b&c=d #e %2F" }),
    ])
      expect(readBack(address)).toEqual(address);
  });

  test("a formal review's rv- id is not a note, and an old rv-….md link still names it", () => {
    const RV = "rv-0123456789abcdef0123456789abcdef";
    expect(mailHref("harbor", at({ view: "asks", note: RV }))).toBe(`/mail/harbor/${RV}?view=asks`);
    expect(mailAddressFrom({ view: "asks", note: [RV] }).note).toBe(RV);
    expect(mailAddressFrom({ view: "asks", note: [`${RV}.md`] }).note).toBe(RV);
    expect(mailAddressFrom({ note: ["projects", "slipway", "plan"] }).note).toBe("projects/slipway/plan.md");
  });

  test("is its own alone, whatever note the page was first loaded on", () => {
    // What the router merges after a refresh on a note: the layouts above still hold it.
    const stale = { slug: "harbor", note: ["projects", "plan.md"] };
    const index = (params: object) => ({ name: "mail/[slug]/index", params: { slug: "harbor", ...params } });
    const read = (more: object, focused?: object) => mailAddressFrom(mailParamsAt("/mail/harbor", { ...stale, ...more }, focused));
    for (const focused of [undefined, index({ to: "pos-26" }), { name: "(workspace)", params: { ...stale, screen: "mail/[slug]/index", params: { slug: "harbor", to: "pos-26" } } }]) {
      expect(read({ to: "pos-26" }, focused)).toEqual(at({ to: "pos-26" }));
    }
    expect(read({})).toEqual(MAIL_HOME);
    expect(read({ view: "tex" })).toEqual(at({ view: "tex" }));
    // Opened from a page outside the console, the layouts hold its whole address.
    expect(read({ view: "asks", thread: "t_1", q: "old" }, index({}))).toEqual(MAIL_HOME);
    // An address that names a note is that note's, and one from another page's route is never mistaken for it.
    const note = { slug: "harbor", note: NOTE.split("/") };
    expect(mailAddressFrom(mailParamsAt(`/mail/harbor/${NOTE}`, { ...note, view: "asks" }, { name: "mail/[slug]/[...note]", params: note }))).toEqual(at({ note: NOTE }));
    expect(mailAddressFrom(mailParamsAt(`/mail/harbor/${NOTE}`, note, { name: "console/[slug]/index", params: { slug: "harbor" } }))).toEqual(at({ note: NOTE }));
  });

  test("a route's own params are decoded once, as the router's hooks decode them", () => {
    const params = { slug: "harbor", note: ["projects", "a%20b", "100% done.md"], q: "%40ada" };
    expect(mailAddressFrom(mailParamsAt("/mail/harbor/projects/a b/100% done.md", {}, { name: "mail/[slug]/[...note]", params }))).toEqual(at({ note: "projects/a b/100% done.md", find: "@ada" }));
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
